// Shared selector behind scripts/affected-specs.mjs, scripts/affected-tests.mjs and scripts/run-selected-specs.mjs.
// selectAffected is pure: changed paths + every candidate file + one selector config (+ an import graph) in, a result value out.
// The config (.planning/config.json, stack.affected.specs / stack.affected.tests) is the project's:
//   file_pattern  regex: which tracked files are candidates (specs or tests)
//   always_run    paths always selected
//   fallback      regexes: a changed harness path matching one widens the selection to every bucket_files bucket; with no
//                 bucket_files it marks the result full: true (checked first, beats ignore); a file a harness path imports
//                 is not itself a harness path (it selects the candidates that import it)
//   ignore        regexes: a changed path matching one affects no test (docs, planning files): never unmapped; an ignored
//                 file is also never selected as an importer's reach; a changed candidate that matches one still selects itself,
//                 and a path with its own map entry still selects what the entry names
//                 (a changed .d.ts, .d.mts or .d.cts file that is only ever type-imported selects nothing and is not unmapped:
//                 it cannot hold runtime code; every other file, however type-looking, stays unmapped)
//   map           [{ match: regex, files: [path templates, $1..$9 from the match], buckets: [names] }]: a changed path
//                 selects the files and the buckets (either list may be empty, not both); a bucket name is only printed
//   bucket_files  optional { bucket: regex }: a selected bucket also selects every candidate the regex matches; when set,
//                 every bucket the map names needs an entry
//   derive        optional { sources: regex, routes: regex ($1 = the route of a page file), aliases: { prefix: dir } }:
//                 the imports of the source files are read; map then applies to each changed path AND every file that
//                 imports it (transitively; a map entry matching the path itself skips its importers' entries); fallback
//                 applies to the changed path only,
//                 a candidate in that set is selected, and a page file in that set selects each candidate whose text (or
//                 the text of a file it imports) names the page's route
//   derive.routes_in_text optional boolean: routes is matched against the text of each source file ($1 of every match is a
//                 route it declares, as a router table does) instead of against its path; a central router that imports every
//                 page makes one page change select every spec naming a route of that router, so use one route file per screen
//   budget        optional { max_files, max_percent }: a run (run-selected-specs.mjs, affected-tests.mjs with a record) above it needs
//                 keep lines (budget.mjs)
//   groups        optional { name: [globs] }: the result lists groups.needed (groups with a selected file; every group when full)
//                 and groups.ungrouped; smoke: [group names] and always_run (paths or globs; a glob is expanded to the matching files also without groups) are then added to a selection that is
//                 not full, apart from the diff's own files: added [{ file, added_by }], never counted by the budget (groups.mjs)
//   tiers, derive.edge_kinds, derive.max_depth, derive.hub, derive.hubs: test-support edges, the depth cap and hubs (hubs.mjs); a
//                 barrel's re-export (export ... from) costs no hop, so a hub still selects the tests importing it through a barrel;
//                 with explain on, the result's cuts lists, per path, the candidates a cap dropped and the cap
//   derive.aliases wins over the aliases the ts adapter reads itself (import-map imports/scopes, tsconfig paths, package.json workspaces, workspace member configs: adapters/aliases.mjs)
//   derive.adapters optional [id]: the language adapters that build the import graph (default ["ts"]; ids: ts, dart,
//                 sql; see adapters/); an adapter also owns the manifest (package.json, pubspec.yaml) whose
//                 dev-only change is no harness change
//   derive.harness_text optional [regex]: a file matching one is not read by the route search (a page registry or oracle that
//                 names routes no spec visits), though it stays in the import graph; unlike fallback it widens nothing
//   derive.migrations optional { match: regex, objects?: [{ match: regex on "schema.name", buckets }] }: a changed path
//                 matching it is parsed for the schema-qualified objects it creates or changes (sqlObjects); each graphed
//                 file naming an object selects as if it had changed, and every object adds the buckets of the first
//                 objects entry matching it (none: every bucket_files bucket); an unparsed statement widens to every bucket
//   kind          optional "unit" (default) or "integration": no hub, depth or test_support cap, and a full selection (or a widening to every bucket while a candidate lies in no bucket_files regex) is every candidate
//   derive.edge_kinds.endpoint, .path, .sql, .http   test-side edges (edge-kinds.mjs, sql-edge.mjs, sql-closure.mjs, http-edge.mjs); under integration test_support
//                 stays a helper of the test side and of the mention scan (it only loses the direct-importers cap)
//   always_run    entries may be { when: [globs], when_group: [names], files: [globs] }: added when a changed path or a selected group matches
//   cost          optional { full_run_seconds, default_file_seconds, files, groups }: an estimate at or above the full run is the whole suite (cost.mjs)
//   a deleted, renamed, unreadable or invalid test or test_support file widens to its group or bucket, else the whole suite (missing.mjs)
// The result's why lists, per changed path, the rule behind each bucket it selected. A changed candidate selects itself.
// Failures are { ok: false, error } values; nothing here throws.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { adaptersOf, DEFAULT_ADAPTERS } from './adapters/index.mjs';
import { sqlObjects } from './adapters/sql.mjs';
import { pinOnlyManifest, ts } from './adapters/ts.mjs';
import { estimateSeconds } from './cost.mjs';
import { edgeSelectors, NO_EDGES } from './edge-kinds.mjs';
import { conditionalFiles, expandAlways, isGlob, withGroups } from './groups.mjs';
import { boundedReach, closure, hubOf } from './hubs.mjs';
import { done, escapeRe, fail, unique, unsafeAlways } from './result.mjs';
import { parseSelectorConfig } from './selector-config.mjs';
import { widenMissing } from './missing.mjs';
import { mentionsOf, sqlNames } from './sql-edge.mjs';

export { parseSelectorConfig, pinOnlyManifest, sqlObjects };
export { ownerDecision, parseSelectionRecord, planRun } from './review-record.mjs';


// $1..$9 only: "$12" is group 1 followed by the character 2. Paths are git paths, always "/"-separated;
// Windows-style paths are not handled.
const expand = (template, match) => template.replace(/\$(\d)/g, (_, i) => match[Number(i)] ?? '');


// The saved record keeps CUT_LIST_MAX files per cut and the full count.
const CUT_LIST_MAX = 20;
export const capCuts = (cuts) => cuts.map((c) => ({ ...c, count: c.files.length, files: c.files.slice(0, CUT_LIST_MAX) }));

const FOLLOWED = new Set(['import', 'part', 'reexport']);
// An edge that costs the importer no hop: the same library (Dart part) or a barrel's re-export (TS export ... from).
const FREE_HOP = new Set(['part', 'reexport']);

// texts: Map of graphed file to its text; files: every path in the tree. Returns a Map of file to the files it imports
// (type-only edges are dropped; a file only type-imported is typeOnly). opts: adapters (default: ts), packages (Dart: package name to its pubspec directory).
export function buildGraph(texts, files, aliases, opts = {}) {
  const { adapters = [ts], packages = new Map(), autoAliases } = opts;
  const ctx = { files, aliases, packages, autoAliases };
  const raw = new Map([...texts].map(([f, text]) => [f, adapters.filter((a) => a.claims(f)).flatMap((a) => a.edges(f, text, ctx))]));
  const edges = new Map([...raw].map(([f, es]) => [f, es.filter((e) => FOLLOWED.has(e.kind))]));
  const targets = (m, keep) => new Set([...m.values()].flatMap((es) => es.filter(keep).map((e) => e.to)));
  const followed = targets(edges, () => true);
  return {
    typeOnly: new Set([...targets(raw, (e) => e.kind === 'type')].filter((f) => !followed.has(f))),
    deps: new Map([...edges].map(([f, es]) => [f, unique(es.map((e) => e.to))])),
    parts: new Set([...edges].flatMap(([f, es]) => es.filter((e) => FREE_HOP.has(e.kind)).map((e) => `${f}\0${e.to}`))),
  };
}

export const importGraph = (texts, files, aliases, opts) => buildGraph(texts, files, aliases, opts).deps;

// The route up to its first dynamic segment after a static one; "" (a root page) names no route a text search can tell apart.
// (group) segments drop anywhere, and a leading dynamic segment ([locale], :lang) is locale-like: drop it while nothing static is kept yet.
const routePrefix = (route) => {
  const kept = [];
  for (const s of route.split('/')) {
    if (s === '' || (s.startsWith('(') && s.endsWith(')'))) continue;
    if (s.includes('[') || s.startsWith(':')) {
      if (kept.length === 0) continue;
      break;
    }
    kept.push(s);
  }
  return kept.join('/');
};

// The route search reads a spec and the helpers beside it (its directory tree) that it imports, never through a harness
// (fallback) file such as a page registry or an application file (one a page imports, such as a table of route constants):
// those, like a seed script's constants, name routes the spec does not visit, and one changed page would select every
// spec that imports them.
function deriver(graph, known, derive, harness, ignored, all) {
  const reverse = new Map();
  for (const [file, deps] of graph.deps) {
    for (const d of deps) reverse.set(d, [...(reverse.get(d) ?? []), file]); // style-gate:ignore the function's own local index
  }
  const textRoutes = new RegExp(derive.routes.source, 'g');
  const routesOf = (f) => (derive.routesInText ? [...(graph.texts.get(f) ?? '').matchAll(textRoutes)].map((m) => m[1].replace(/^\/+/, '')) : [derive.routes.exec(f)?.[1]]).filter((r) => r !== undefined);
  const isPage = (f) => (derive.routesInText ? routesOf(f).length > 0 : derive.routes.test(f));
  const app = new Set([...graph.deps.keys()].filter(isPage).flatMap((page) => closure(page, graph.deps)));
  const unread = (f) => harness(f) || derive.harnessText.some((re) => re.test(f));
  const besideSpec = (c) => (f) => f.startsWith(`${path.posix.dirname(c)}/`) && !unread(f) && !app.has(f);
  const reachText = new Map([...known].map((c) => [c, closure(c, graph.deps, besideSpec(c)).map((f) => graph.texts.get(f) ?? '').join('\n')]));
  const routeSpecs = (files) => {
    const prefixes = unique(files.flatMap(routesOf).map(routePrefix).filter((p) => p !== ''));
    const res = prefixes.map((p) => new RegExp(`/${escapeRe(p)}(?![\\w-])`));
    return res.length === 0 ? [] : [...known].filter((c) => res.some((re) => re.test(reachText.get(c))));
  };
  const isPart = (from, to) => (graph.parts ?? new Set()).has(`${from}\0${to}`);
  const walk = (p, maxDepth) => boundedReach(p, reverse, { isPart, enter: (f) => !ignored(f), maxDepth });
  const edges = derive.edges.endpoint || derive.edges.path
    ? edgeSelectors({ kinds: derive.edges, graph, known, all, testSupport: derive.testSupport }) : NO_EDGES;
  return { reach: (p) => walk(p, derive.maxDepth), direct: (p) => walk(p, 1), uncapped: (p) => walk(p, Infinity), routeSpecs, ...edges };
}

const NO_DERIVE = { reach: (p) => [p], direct: (p) => [p], uncapped: (p) => [p], routeSpecs: () => [], ...NO_EDGES };

// The graphed files (other than the migration) whose text names the object as a schema-qualified token.
const callersOf = (texts, object, self, isSupport) => {
  const re = new RegExp(`(?<![\\w.])${escapeRe(object)}(?!\\w)`, 'i');
  return [...texts].filter(([f, t]) => f !== self && !isSupport(f) && re.test(t)).map(([f]) => f);
};

// Places one changed path: the candidates it selects, the buckets it names and why.
function placer({ config, known, graph, derived, everyBucket, ignored }) {
  const isSupport = (f) => config.derive?.testSupport?.test(f) ?? false;
  const skipSupport = (f) => !config.integration && isSupport(f);
  const mappedFor = (p) => config.map.flatMap((m) => {
    const match = m.re.exec(p);
    return match ? m.files.map((t) => expand(t, match)).filter((f) => known.has(f)) : [];
  });
  // The candidates a cap (test_support, max_depth, hub) cut from p's reach: what the saved record lists as dropped.
  const cutBy = (p, cause, files) => {
    const lost = derived.uncapped(p).filter((q) => known.has(q) && !files.includes(q));
    return lost.length === 0 ? [] : [{ path: p, cause, files: lost }];
  };
  const bucketsFor = (p) => config.map.flatMap((m) => (m.re.test(p) ? m.buckets : []));
  // A map entry that matches the changed path itself is the specific rule: the map entries of its importers are skipped.
  const placeReach = (p) => {
    const support = !config.integration && (config.derive?.testSupport?.test(p) ?? false);
    const own = support ? derived.direct(p) : derived.reach(p);
    const reach = unique([...own, ...derived.httpCallers(own).flatMap(derived.reach)]);
    const mapped = config.map.some((m) => m.re.test(p)) ? [p] : reach;
    const candidates = reach.filter((q) => known.has(q));
    const routed = support ? [] : derived.routeSpecs(reach);
    const sideEdges = { endpoint: derived.endpointSpecs(reach), path: derived.pathSpecs([p]) };
    const files = unique([...candidates, ...mapped.flatMap(mappedFor), ...routed, ...sideEdges.endpoint, ...sideEdges.path]);
    const hub = support || !config.derive || config.integration ? null : hubOf(p, { count: files.length, total: known.size }, config.derive);
    const sqlCalled = derived.httpWide(own);
    const widen = sqlCalled.length === 0 ? {} : { widen: `${p} is called over http from SQL (${sqlCalled.join(', ')}): the tests of the calling functions are not traced` };
    if (hub) return { ...placeHub(p, hub), ...widen };
    const cause = support ? 'test_support: direct importers only' : `max_depth ${config.derive?.maxDepth}`;
    const capped = support || (config.derive?.maxDepth ?? Infinity) < Infinity;
    return { ...placeFlat(p, { support, mapped, candidates, routed, sideEdges, files }), ...widen, cuts: capped ? cutBy(p, cause, files) : [] };
  };
  const placeFlat = (p, { support, mapped, candidates, routed, sideEdges = { endpoint: [], path: [] }, files }) => {
    const via = mapped.filter((q) => bucketsFor(q).length > 0);
    const buckets = unique(mapped.flatMap(bucketsFor));
    const fresh = (list) => list.filter((f) => !candidates.includes(f) && !routed.includes(f)).length;
    const edges = [['import', candidates.length], ['route', routed.filter((f) => !candidates.includes(f)).length], ['endpoint', fresh(sideEdges.endpoint)], ['path', fresh(sideEdges.path)]];
    return {
      path: p,
      files,
      buckets,
      why: buckets.length === 0 ? [] : [`${p}: buckets ${buckets.join(', ')} by the map entries of ${via.join(', ')}`],
      paths: edges.filter(([, n]) => n > 0).map(([edge, n]) => `${p}: kind=${support ? 'test_support' : 'source'}, edge=${edge}, n=${n}`),
      hubs: [],
      cuts: [],
    };
  };
  // A hub selects its tier, the candidates that import it directly or name its own route, and what the map names for it.
  const placeHub = (p, hub) => {
    const tier = (config.tiers[hub.tier] ?? []).filter((f) => known.has(f));
    const files = unique([...tier, ...derived.direct(p).filter((q) => known.has(q)), ...derived.routeSpecs([p]), ...mappedFor(p)]);
    const buckets = unique(bucketsFor(p));
    const pct = Math.round(hub.percent);
    return {
      path: p,
      files,
      buckets,
      why: buckets.length === 0 ? [] : [`${p}: buckets ${buckets.join(', ')} by its own map entry`],
      paths: [`${p}: kind=hub, edge=import, n=${files.length} (${hub.declared ? 'declared hub' : `reach ${pct}% of candidates`}; tier ${hub.tier ?? 'none'}, direct users)`],
      hubs: [{ path: p, declared: hub.declared, percent: pct, tier: hub.tier ?? null, selected: files.length }],
      cuts: cutBy(p, 'hub: direct importers only', files),
    };
  };
  // A changed migration selects through the files that name its objects, plus, for every object (a table is reached
  // through functions no file names), the buckets of the first derive.migrations.objects entry matching "schema.name"
  // (none: every bucket); a statement the parser cannot place widens to every bucket.
  const placeMigration = (p, rules) => {
    const loose = config.derive.edges.sql;
    const objects = loose ? sqlNames(graph.sql?.get(p), graph.sql) : sqlObjects(graph.sql?.get(p));
    if (!objects.ok) return { path: p, files: [], buckets: everyBucket, wide: true, why: [`${p}: ${objects.error}; every named bucket`], paths: [], hubs: [], cuts: [] };
    const callers = objects.value.map((o) => ({ o, files: loose ? mentionsOf({ texts: graph.texts, name: o, self: p, skip: skipSupport, isCandidate: (f) => known.has(f) || isSupport(f), isMigration: (f) => migrations.match.test(f) }) : callersOf(graph.texts, o, p, skipSupport) }));
    const readers = derived.pathSpecs([p]).filter((f) => known.has(f));
    const fromCallers = [...unique(callers.flatMap((c) => c.files)).map(placeReach), ...readers.map(placeReach)];
    const ruleFor = (o) => rules.find((r) => r.re.test(o))?.buckets ?? everyBucket;
    const ruled = callers.map(({ o, files }) => ({ o, files, buckets: ruleFor(o) }));
    return {
      path: p,
      wide: ruled.some((x) => !rules.some((r) => r.re.test(x.o))),
      files: unique(fromCallers.flatMap((x) => x.files)),
      buckets: unique([...fromCallers.flatMap((x) => x.buckets), ...ruled.flatMap((x) => x.buckets)]),
      paths: [...fromCallers.flatMap((x) => x.paths), `${p}: kind=source, edge=migration, n=${unique(fromCallers.flatMap((x) => x.files)).length}`],
      hubs: fromCallers.flatMap((x) => x.hubs),
      cuts: fromCallers.flatMap((x) => x.cuts),
      why: [
        ...ruled.filter((x) => x.buckets.length > 0).map(({ o, files, buckets }) => `${p}: ${o} buckets ${buckets.join(', ')}; named by ${files.join(', ') || 'no file'}`),
        ...fromCallers.flatMap((x) => x.why),
      ],
    };
  };
  const migrations = graph && config.derive?.migrations;
  const place = (p) => (migrations?.match.test(p) ? placeMigration(p, migrations.objects) : placeReach(p));
  // An ignored path selects nothing, except a changed candidate (it selects itself: its own test still runs) and a path
  // with its own map entry (the map names the tests that read it, such as a docs or planning checker).
  const ownEntry = (p) => config.map.some((m) => m.re.test(p));
  return (p) => (ignored(p) && !ownEntry(p) ? { path: p, files: known.has(p) ? [p] : [], buckets: [], why: [], paths: [], hubs: [], cuts: [] } : place(p));
}

// The whole suite (every candidate, every group) replaces a selection when the kind is integration and the selection is full (a
// fallback or unmapped path with no bucket to widen to, or a widening to every bucket while a candidate lies in no bucket_files
// bucket: a bucket widening cannot reach it), or when its estimated seconds reach the cost rule's full run; else null.
function wholeSuite({ config, known, full, files, grouped, changed, forced }) {
  const estimated = config.cost ? estimateSeconds(config.cost, files, grouped?.groups.needed ?? []) : null;
  const overCost = estimated !== null && estimated >= config.cost.limit;
  if (!forced && !overCost && !(config.integration && full)) return null;
  const every = [...known].sort();
  const all = config.groups ? withGroups({ config, known, full: true, changed, fromChanges: every }) : null;
  const reason = forced ?? (overCost ? `estimated ${estimated} s reaches the full run of ${config.cost.limit} s: the full suite` : undefined);
  return { files: every, reason, groups: all?.groups, extra: { wholeSuite: true, ...(estimated === null ? {} : { cost: { estimated, limit: config.cost.limit } }) } };
}

// A fallback or unmapped path widens to every bucket_files bucket (full: false); a UI selection never means every
// candidate. Without bucket_files (the test selector) it marks full: true: the files are still only the selected ones and
// the set is no regression net for the diff. A changed non-candidate, non-ignored path with nothing selected beyond
// always_run is an error value, never a pass.
export function selectAffected({ changed, all, config, graph = null, missing = [] }) {
  const known = new Set(all.filter((f) => config.filePattern.test(f)));
  const strayTier = Object.entries(config.tiers).flatMap(([name, files]) => files.map((f) => [name, f])).find(([, f]) => !known.has(f));
  if (strayTier) return fail(`tier ${strayTier[0]} entry ${JSON.stringify(strayTier[1])} is not a known candidate file`);
  const harness = (f) => config.fallback.some((re) => re.test(f));
  const ignored = (f) => config.ignore.some((re) => re.test(f));
  const derived = graph && config.derive ? deriver(graph, known, config.derive, harness, ignored, all) : NO_DERIVE;
  const everyBucket = config.bucketFiles ? [...config.bucketFiles.keys()] : [];
  const placed = changed.map(placer({ config, known, graph, derived, everyBucket, ignored }));
  const typesOnly = (p) => graph?.typeOnly?.has(p) === true && /\.d\.[mc]?ts$/.test(p);
  const isSource = (p) => !ignored(p) && !config.filePattern.test(p) && !typesOnly(p);
  const fallbackHit = placed.find((x) => harness(x.path));
  const unmapped = placed.find((x) => isSource(x.path) && x.files.length === 0 && x.buckets.length === 0);
  const wideHit = placed.find((x) => x.widen !== undefined);
  const why = fallbackHit ? `fallback path ${fallbackHit.path}` : wideHit ? wideHit.widen : unmapped && `unmapped path ${unmapped.path}`;
  const widened = why ? everyBucket : [];
  const widenedBy = unique(placed.filter((x) => x.widen !== undefined || harness(x.path) || (isSource(x.path) && x.files.length === 0 && x.buckets.length === 0)).map((x) => x.path));
  const gone = widenMissing({ missing, config, known });
  const buckets = unique([...placed.flatMap((x) => x.buckets), ...widened, ...gone.buckets]);
  const bucketFiles = config.bucketFiles ? [...known].filter((f) => buckets.some((b) => config.bucketFiles.get(b).test(f))) : [];
  const fromChanges = unique([...placed.flatMap((x) => x.files), ...bucketFiles, ...gone.files]);
  const full = why !== undefined && widened.length === 0;
  const grouped = config.groups ? withGroups({ config, known, full, changed, fromChanges }) : null;
  const plain = grouped ? [] : conditionalFiles(config.alwaysWhen, { changed, files: fromChanges, known, inGroupOf: () => false }).filter((f) => !fromChanges.includes(f));
  const files = grouped?.files ?? unique([...expandAlways(config.always, known), ...plain, ...fromChanges]);
  // why: one line per changed path that selected a bucket, naming the rule; additive to the earlier output shape.
  const bucketWhy = [...new Set([...placed.flatMap((x) => x.why), ...gone.why])];
  const explain = {
    ...(config.explain ? { paths: placed.flatMap((x) => x.paths), hubs: placed.flatMap((x) => x.hubs), cuts: placed.flatMap((x) => x.cuts) } : {}),
    ...(grouped ? { groups: grouped.groups, added: grouped.added } : plain.length > 0 ? { added: plain.map((file) => ({ file, added_by: 'always_run' })) } : {}),
  };
  // widenedBy names every path that widened the run: with a budget, as before, and with the integration kind or a cost rule.
  const widening = config.budget || config.integration || config.cost ? { widenedBy } : {};
  const outsideBuckets = config.bucketFiles ? [...known].some((f) => ![...config.bucketFiles.values()].some((re) => re.test(f))) : false;
  const whole = wholeSuite({ config, known, full: full || ((why !== undefined || placed.some((x) => x.wide)) && outsideBuckets), files, grouped, changed, forced: gone.whole ?? undefined });
  if (whole) return done({ full: true, files: whole.files, buckets, reason: whole.reason ?? why, ...(why ? widening : {}), why: bucketWhy, ...explain, ...whole.extra, ...(whole.groups ? { groups: whole.groups, added: [] } : {}) });
  if (why) {
    return done(widened.length > 0
      ? { full: false, files, buckets, reason: `${why} widens to every named bucket`, ...widening, why: bucketWhy, ...explain }
      : { full: true, files, buckets, reason: why, ...(config.integration || config.cost ? widening : {}), why: bucketWhy, ...explain });
  }
  const namedOnly = buckets.filter((b) => !config.bucketFiles?.has(b));
  if (changed.some(isSource) && fromChanges.length === 0 && namedOnly.length === 0) {
    return fail(`empty selection: changed source paths select nothing beyond always_run (buckets: ${buckets.join(', ')})`);
  }
  return done({ full: false, files, buckets, reason: gone.why.length > 0 ? gone.why.join('; ') : changed.length === 0 ? 'no changes: always-run set' : 'changed paths mapped', why: bucketWhy, ...explain });
}

// A large repository lists more than Node's 1 MiB spawnSync default (ENOBUFS would fail every run closed).
const GIT_MAX_BUFFER = 256 * 1024 * 1024;
const gitRaw = (args, cwd) => {
  const r = spawnSync('git', args, { encoding: 'utf8', cwd, maxBuffer: GIT_MAX_BUFFER });
  if (r.error || r.status !== 0) return fail(`git ${args[0]} failed`);
  return done(r.stdout);
};
const gitLines = (args, cwd) => {
  const r = gitRaw(args, cwd);
  return r.ok ? done(r.value.split('\0').filter((l) => l !== '')) : r;
};

export function readConfigKey(file, key) {
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fail(`${file} unreadable or not JSON`); }
  return done(parsed?.stack?.affected?.[key]);
}


// always_run is printed, so each entry must be a repo-relative path of a known candidate.
function checkAlwaysRun(always, known) {
  const bad = always.find((p) => unsafeAlways(p) || (isGlob(p) ? expandAlways([p], known).length === 0 : !known.has(p)));
  return bad === undefined ? done(always) : fail(`always_run entry ${JSON.stringify(bad)} is not a known candidate file`);
}

// A file deleted in the working tree has no text and so no imports of its own.
const readText = (cwd, f) => {
  try { return fs.readFileSync(path.join(cwd, f), 'utf8'); } catch { return null; }
};

const adaptersOfConfig = (config) => config.derive?.adapters ?? adaptersOf(DEFAULT_ADAPTERS);

function readGraph(cwd, all, config) {
  if (!config.derive) return null;
  const graphed = all.filter((f) => config.derive.sources.test(f) || config.filePattern.test(f));
  const texts = new Map(graphed.map((f) => [f, readText(cwd, f)]).filter(([, t]) => t !== null));
  const migrations = config.derive.migrations;
  const sql = new Map(migrations ? all.filter((f) => migrations.match.test(f)).map((f) => [f, readText(cwd, f)]) : []);
  const adapters = config.derive.adapters;
  const extra = adapters.reduce((acc, a) => ({ ...acc, ...(a.context?.(all, (f) => readText(cwd, f)) ?? {}) }), {});
  return { texts, sql, ...buildGraph(texts, new Set(all), config.derive.aliases, { adapters, ...extra }) };
}

const readable = (cwd, f) => {
  try { fs.accessSync(path.join(cwd, f), fs.constants.R_OK); return fs.statSync(path.join(cwd, f)).isFile(); } catch { return false; }
};

// The test and helper files (test_support) the diff or the tree names that cannot be read: deleted, renamed away, a dangling
// link, a directory. A helper under an ignore pattern is the project's own "affects no test".
function missingFiles(cwd, config, diff, all) {
  const helper = config.derive?.testSupport;
  const testish = (f) => config.filePattern.test(f) || (helper?.test(f) === true && !config.ignore.some((re) => re.test(f)));
  const listed = new Set(all);
  return unique([...all, ...diff.filter((f) => !listed.has(f))].filter(testish).filter((f) => !readable(cwd, f)));
}

const pinOnlyAt = (cwd, base, candidates, manifest, file) => {
  const before = gitRaw(['show', `${base}:${file}`], cwd);
  const after = readText(cwd, file);
  const imported = new Set(candidates.flatMap((c) => manifest.imported(readText(cwd, c) ?? '')));
  return before.ok && after !== null && manifest.pinOnly(before.value, after, imported);
};

// Edge: git, the config file and (with derive) the graphed sources are read here. The value is { selection, candidates }.
// base is required: the diff runs from merge-base(base, HEAD) to the working tree (committed, staged, unstaged, untracked).
const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : v !== null && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
export const configDigest = (raw) => createHash('sha256').update(JSON.stringify(canonical(raw))).digest('hex');

// own: record files of this run (relative to the working directory) that are never changed paths.
export function runAffected(key, base, own = []) {
  if (typeof base !== 'string' || base === '') return fail('a base ref argument is required');
  const top = gitRaw(['rev-parse', '--show-toplevel']);
  if (!top.ok) return top;
  const cwd = top.value.trim();
  const raw = readConfigKey(path.join(cwd, '.planning', 'config.json'), key);
  if (!raw.ok) return raw;
  const config = parseSelectorConfig(raw.value, `stack.affected.${key}`);
  if (!config.ok) return config;
  const tip = gitRaw(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`], cwd);
  if (!tip.ok) return fail(`base ${JSON.stringify(base)} is not a known commit`);
  const mergeBase = gitRaw(['merge-base', tip.value.trim(), 'HEAD'], cwd);
  if (!mergeBase.ok) return fail('merge-base of the base ref and HEAD cannot be resolved');
  const diff = gitLines(['diff', '--name-only', '--no-renames', '-z', '--end-of-options', mergeBase.value.trim()], cwd);
  const untracked = gitLines(['ls-files', '-z', '--others', '--exclude-standard'], cwd);
  const tracked = gitLines(['ls-files', '-z'], cwd);
  const failed = [diff, untracked, tracked].find((r) => !r.ok);
  if (failed) return failed;
  const listed = [...tracked.value, ...untracked.value];
  const missing = missingFiles(cwd, config.value, diff.value, listed);
  const all = listed.filter((f) => !missing.includes(f));
  const candidates = unique(all.filter((f) => config.value.filePattern.test(f)));
  const always = checkAlwaysRun([...config.value.always, ...config.value.alwaysWhen.flatMap((r) => r.files)], new Set(candidates));
  if (!always.ok) return always;
  const manifests = adaptersOfConfig(config.value).flatMap((a) => (a.manifest ? [a.manifest] : []));
  const harnessChange = (f) => {
    const manifest = manifests.find((m) => m.match.test(f));
    return !manifest || !pinOnlyAt(cwd, mergeBase.value.trim(), candidates, manifest, f);
  };
  const ownPaths = new Set(own.map((p) => path.relative(cwd, path.resolve(p)).split(path.sep).join('/')));
  const changed = [...diff.value, ...untracked.value].filter((f) => !ownPaths.has(f) && !missing.includes(f)).filter(harnessChange);
  const selection = selectAffected({ changed, all, config: config.value, graph: readGraph(cwd, all, config.value), missing });
  const head = gitRaw(['rev-parse', 'HEAD'], cwd);
  return selection.ok ? done({ selection: selection.value, candidates, changed, budget: config.value.budget, digest: configDigest(raw.value), head: head.ok ? head.value.trim() : null }) : selection;
}
