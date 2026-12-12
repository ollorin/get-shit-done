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
//   budget        optional { max_files, max_percent }: a UI run (run-selected-specs.mjs only, not the test selection) above it needs
//                 keep lines (budget.mjs)
//   tiers, derive.edge_kinds, derive.max_depth, derive.hub, derive.hubs: test-support edges, the depth cap and hubs (hubs.mjs); a
//                 barrel's re-export (export ... from) costs no hop, so a hub still selects the tests importing it through a barrel;
//                 with explain on, the result's cuts lists, per path, the candidates a cap dropped and the cap
//   derive.aliases wins over the aliases the ts adapter reads itself (import-map imports/scopes, tsconfig paths, package.json workspaces: adapters/aliases.mjs)
//   derive.adapters optional [id]: the language adapters that build the import graph (default ["ts"]; ids: ts, dart,
//                 sql; see adapters/); an adapter also owns the manifest (package.json, pubspec.yaml) whose
//                 dev-only change is no harness change
//   derive.harness_text optional [regex]: a file matching one is not read by the route search (a page registry or oracle that
//                 names routes no spec visits), though it stays in the import graph; unlike fallback it widens nothing
//   derive.migrations optional { match: regex, objects?: [{ match: regex on "schema.name", buckets }] }: a changed path
//                 matching it is parsed for the schema-qualified objects it creates or changes (sqlObjects); each graphed
//                 file naming an object selects as if it had changed, and every object adds the buckets of the first
//                 objects entry matching it (none: every bucket_files bucket); an unparsed statement widens to every bucket
// The result's why lists, per changed path, the rule behind each bucket it selected. A changed candidate selects itself.
// Failures are { ok: false, error } values; nothing here throws.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { adapterIds, adaptersOf, DEFAULT_ADAPTERS } from './adapters/index.mjs';
import { sqlObjects } from './adapters/sql.mjs';
import { pinOnlyManifest, ts } from './adapters/ts.mjs';
import { parseBudget } from './budget.mjs';
import { boundedReach, hubOf, parseAccountable, parseTiers } from './hubs.mjs';
import { done, fail, unique } from './result.mjs';

export { pinOnlyManifest, sqlObjects };

const isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// A bucket name reaches a shell as --bucket=<name>: a positive rule, no separators or metacharacters.
const BUCKET_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const isEntry = (m) => {
  if (!m || typeof m.match !== 'string') return false;
  const { files = [], buckets = [] } = m;
  return isStrings(files) && isStrings(buckets) && files.length + buckets.length > 0;
};

function compile(source, what) {
  if (typeof source !== 'string') return fail(`${what} must be a string`);
  try { return done(new RegExp(source)); } catch { return fail(`${what} is not a valid regex`); }
}

function compileAll(sources, what) {
  const results = sources.map((s, i) => compile(s, `${what}[${i}]`));
  const bad = results.find((r) => !r.ok);
  return bad ?? done(results.map((r) => r.value));
}

function parseBucketFiles(raw, key, map) {
  if (raw === undefined) return done(null);
  if (!isPlainObject(raw)) return fail(`${key}.bucket_files must be an object of bucket name to regex`);
  const names = Object.keys(raw);
  if (!names.every((n) => BUCKET_RE.test(n))) return fail(`${key}.bucket_files names must match ${BUCKET_RE.source}`);
  const compiled = compileAll(names.map((n) => raw[n]), `${key}.bucket_files`);
  if (!compiled.ok) return compiled;
  const missing = map.flatMap((m) => m.buckets ?? []).find((b) => !Object.hasOwn(raw, b));
  if (missing !== undefined) return fail(`${key}.map bucket ${missing} has no ${key}.bucket_files entry`);
  return done(new Map(names.map((n, i) => [n, compiled.value[i]])));
}

function parseMigrations(raw, key, bucketFiles) {
  if (raw === undefined) return done(null);
  const what = `${key}.derive.migrations`;
  const rawObjects = isPlainObject(raw) ? raw.objects ?? [] : null;
  const okObjects = isPlainObject(raw) && Object.keys(raw).every((k) => k === 'match' || k === 'objects')
    && Array.isArray(rawObjects)
    && rawObjects.every((o) => isPlainObject(o) && isStrings(o.buckets) && o.buckets.length > 0);
  if (!okObjects) return fail(`${what} must be { match, objects?: [{ match, buckets }] } with buckets non-empty`);
  const names = rawObjects.flatMap((o) => o.buckets);
  if (names.length > 0 && (!bucketFiles || !names.every((b) => bucketFiles.has(b)))) return fail(`${what} buckets need ${key}.bucket_files entries`);
  const m = compile(raw.match, `${what}.match`);
  const objects = compileAll(rawObjects.map((o) => o.match), `${what}.objects`);
  const bad = [m, objects].find((x) => !x.ok);
  return bad ?? done({ match: m.value, objects: rawObjects.map((o, i) => ({ re: objects.value[i], buckets: o.buckets })) });
}

function parseDerive(raw, key, bucketFiles, tiers) {
  if (raw === undefined) return done(null);
  if (!isPlainObject(raw)) return fail(`${key}.derive must be an object`);
  const { sources, routes, aliases = {}, harness_text: harnessText = [], adapters = DEFAULT_ADAPTERS, routes_in_text: routesInText = false } = raw;
  if (typeof routesInText !== 'boolean') return fail(`${key}.derive.routes_in_text must be a boolean`);
  if (!isStrings(adapters) || !adapters.every((id) => adapterIds().includes(id))) {
    return fail(`${key}.derive.adapters must list ids from ${adapterIds().join(', ')}`);
  }
  if (!isStrings(harnessText)) return fail(`${key}.derive.harness_text must be an array of regex strings`);
  if (!isPlainObject(aliases) || !Object.values(aliases).every((d) => typeof d === 'string')) {
    return fail(`${key}.derive.aliases must map import prefixes to directories`);
  }
  const s = compile(sources, `${key}.derive.sources`);
  const r = compile(routes, `${key}.derive.routes`);
  const m = parseMigrations(raw.migrations, key, bucketFiles);
  const h = compileAll(harnessText, `${key}.derive.harness_text`);
  const accountable = parseAccountable(raw, tiers, key);
  const bad = [s, r, m, h, accountable].find((x) => !x.ok);
  return bad ?? done({ sources: s.value, routes: r.value, aliases: Object.entries(aliases), migrations: m.value, harnessText: h.value, routesInText, adapters: adaptersOf(adapters), ...accountable.value });
}

export function parseSelectorConfig(raw, key) {
  if (!isPlainObject(raw)) return fail(`${key} is not configured`);
  const { file_pattern: pattern, always_run: always = [], fallback = [], ignore = [], map = [] } = raw;
  if (!isStrings(always) || !isStrings(fallback) || !isStrings(ignore)) {
    return fail(`${key}.always_run, ${key}.fallback and ${key}.ignore must be arrays of strings`);
  }
  if (!Array.isArray(map) || !map.every(isEntry)) {
    return fail(`${key}.map must be an array of { match, files, buckets } with files or buckets non-empty`);
  }
  if (!map.every((m) => (m.buckets ?? []).every((b) => BUCKET_RE.test(b)))) {
    return fail(`${key}.map bucket names must match ${BUCKET_RE.source}`);
  }
  const filePattern = compile(pattern, `${key}.file_pattern`);
  const fallbackRes = compileAll(fallback, `${key}.fallback`);
  const ignoreRes = compileAll(ignore, `${key}.ignore`);
  const mapRes = compileAll(map.map((m) => m.match), `${key}.map.match`);
  const bucketFiles = parseBucketFiles(raw.bucket_files, key, map);
  const budget = parseBudget(raw.budget, key);
  const tiers = parseTiers(raw.tiers, key);
  const derive = bucketFiles.ok && tiers.ok ? parseDerive(raw.derive, key, bucketFiles.value, tiers.value) : bucketFiles;
  const bad = [filePattern, fallbackRes, ignoreRes, mapRes, bucketFiles, tiers, budget, derive].find((r) => !r.ok);
  if (bad) return bad;
  return done({
    filePattern: filePattern.value,
    always,
    fallback: fallbackRes.value,
    ignore: ignoreRes.value,
    map: map.map((m, i) => ({ re: mapRes.value[i], files: m.files ?? [], buckets: m.buckets ?? [] })),
    bucketFiles: bucketFiles.value,
    derive: derive.value,
    tiers: tiers.value,
    budget: budget.value,
    explain: budget.value !== null || (derive.value !== null && (derive.value.testSupport !== null || derive.value.maxDepth < Infinity || derive.value.hub !== null || derive.value.hubs.length > 0)),
  });
}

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

// Every file reachable from start along edges, entering only files enter() accepts (start always).
function closure(start, edges, enter = () => true) {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    for (const next of edges.get(queue.shift()) ?? []) {
      if (!seen.has(next) && enter(next)) { seen.add(next); queue.push(next); } // style-gate:ignore the walk's own local set and queue
    }
  }
  return [...seen];
}

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The route up to its first dynamic segment; "" (a root page) names no route a text search can tell apart.
const routePrefix = (route) => {
  const segments = route.split('/');
  const dynamic = segments.findIndex((s) => s.includes('[') || s.startsWith(':'));
  return (dynamic < 0 ? segments : segments.slice(0, dynamic)).join('/').replace(/\/+$/, '');
};

// The route search reads a spec and the helpers beside it (its directory tree) that it imports, never through a harness
// (fallback) file such as a page registry or an application file (one a page imports, such as a table of route constants):
// those, like a seed script's constants, name routes the spec does not visit, and one changed page would select every
// spec that imports them.
function deriver(graph, known, derive, harness, ignored) {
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
  return { reach: (p) => walk(p, derive.maxDepth), direct: (p) => walk(p, 1), uncapped: (p) => walk(p, Infinity), routeSpecs };
}

const NO_DERIVE = { reach: (p) => [p], direct: (p) => [p], uncapped: (p) => [p], routeSpecs: () => [] };

// The graphed files (other than the migration) whose text names the object as a schema-qualified token.
const callersOf = (texts, object, self, isSupport) => {
  const re = new RegExp(`(?<![\\w.])${escapeRe(object)}(?!\\w)`, 'i');
  return [...texts].filter(([f, t]) => f !== self && !isSupport(f) && re.test(t)).map(([f]) => f);
};

// Places one changed path: the candidates it selects, the buckets it names and why.
function placer({ config, known, graph, derived, everyBucket, ignored }) {
  const isSupport = (f) => config.derive?.testSupport?.test(f) ?? false;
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
    const support = config.derive?.testSupport?.test(p) ?? false;
    const reach = support ? derived.direct(p) : derived.reach(p);
    const mapped = config.map.some((m) => m.re.test(p)) ? [p] : reach;
    const candidates = reach.filter((q) => known.has(q));
    const routed = support ? [] : derived.routeSpecs(reach);
    const files = unique([...candidates, ...mapped.flatMap(mappedFor), ...routed]);
    const hub = support || !config.derive ? null : hubOf(p, { count: files.length, total: known.size }, config.derive);
    if (hub) return placeHub(p, hub);
    const cause = support ? 'test_support: direct importers only' : `max_depth ${config.derive?.maxDepth}`;
    const capped = support || (config.derive?.maxDepth ?? Infinity) < Infinity;
    return { ...placeFlat(p, { support, mapped, candidates, routed, files }), cuts: capped ? cutBy(p, cause, files) : [] };
  };
  const placeFlat = (p, { support, mapped, candidates, routed, files }) => {
    const via = mapped.filter((q) => bucketsFor(q).length > 0);
    const buckets = unique(mapped.flatMap(bucketsFor));
    const edges = [['import', candidates.length], ['route', routed.filter((f) => !candidates.includes(f)).length]];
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
    const objects = sqlObjects(graph.sql?.get(p));
    if (!objects.ok) return { path: p, files: [], buckets: everyBucket, why: [`${p}: ${objects.error}; every named bucket`], paths: [], hubs: [], cuts: [] };
    const callers = objects.value.map((o) => ({ o, files: callersOf(graph.texts, o, p, isSupport) }));
    const fromCallers = unique(callers.flatMap((c) => c.files)).map(placeReach);
    const ruleFor = (o) => rules.find((r) => r.re.test(o))?.buckets ?? everyBucket;
    const ruled = callers.map(({ o, files }) => ({ o, files, buckets: ruleFor(o) }));
    return {
      path: p,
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

// A fallback or unmapped path widens to every bucket_files bucket (full: false); a UI selection never means every
// candidate. Without bucket_files (the test selector) it marks full: true: the files are still only the selected ones and
// the set is no regression net for the diff. A changed non-candidate, non-ignored path with nothing selected beyond
// always_run is an error value, never a pass.
export function selectAffected({ changed, all, config, graph = null }) {
  const known = new Set(all.filter((f) => config.filePattern.test(f)));
  const strayTier = Object.entries(config.tiers).flatMap(([name, files]) => files.map((f) => [name, f])).find(([, f]) => !known.has(f));
  if (strayTier) return fail(`tier ${strayTier[0]} entry ${JSON.stringify(strayTier[1])} is not a known candidate file`);
  const harness = (f) => config.fallback.some((re) => re.test(f));
  const ignored = (f) => config.ignore.some((re) => re.test(f));
  const derived = graph && config.derive ? deriver(graph, known, config.derive, harness, ignored) : NO_DERIVE;
  const everyBucket = config.bucketFiles ? [...config.bucketFiles.keys()] : [];
  const placed = changed.map(placer({ config, known, graph, derived, everyBucket, ignored }));
  const typesOnly = (p) => graph?.typeOnly?.has(p) === true && /\.d\.[mc]?ts$/.test(p);
  const isSource = (p) => !ignored(p) && !config.filePattern.test(p) && !typesOnly(p);
  const fallbackHit = placed.find((x) => harness(x.path));
  const unmapped = placed.find((x) => isSource(x.path) && x.files.length === 0 && x.buckets.length === 0);
  const why = fallbackHit ? `fallback path ${fallbackHit.path}` : unmapped && `unmapped path ${unmapped.path}`;
  const widened = why ? everyBucket : [];
  const widenedBy = unique(placed.filter((x) => harness(x.path) || (isSource(x.path) && x.files.length === 0 && x.buckets.length === 0)).map((x) => x.path));
  const buckets = unique([...placed.flatMap((x) => x.buckets), ...widened]);
  const bucketFiles = config.bucketFiles ? [...known].filter((f) => buckets.some((b) => config.bucketFiles.get(b).test(f))) : [];
  const fromChanges = unique([...placed.flatMap((x) => x.files), ...bucketFiles]);
  const files = unique([...config.always, ...fromChanges]);
  // why: one line per changed path that selected a bucket, naming the rule; additive to the earlier output shape.
  const bucketWhy = [...new Set(placed.flatMap((x) => x.why))];
  const explain = config.explain ? { paths: placed.flatMap((x) => x.paths), hubs: placed.flatMap((x) => x.hubs), cuts: placed.flatMap((x) => x.cuts) } : {};
  if (why) {
    return done(widened.length > 0
      ? { full: false, files, buckets, reason: `${why} widens to every named bucket`, ...(config.budget ? { widenedBy } : {}), why: bucketWhy, ...explain }
      : { full: true, files, buckets, reason: why, why: bucketWhy, ...explain });
  }
  const namedOnly = buckets.filter((b) => !config.bucketFiles?.has(b));
  if (changed.some(isSource) && fromChanges.length === 0 && namedOnly.length === 0) {
    return fail(`empty selection: changed source paths select nothing beyond always_run (buckets: ${buckets.join(', ')})`);
  }
  return done({ full: false, files, buckets, reason: changed.length === 0 ? 'no changes: always-run set' : 'changed paths mapped', why: bucketWhy, ...explain });
}

// The review record of a selection (scripts/run-selected-specs.mjs): one "base: <ref>" line, one "review: ok" or
// "review: add" line, and with "add" one or more "add: <candidate> # <reason>" lines; any "keep: <spec> # <changed path>:
// <behaviour>" lines (what a run above the budget needs, budget.mjs); at most one
// "scope: <path or * glob>... # D-NN" line (an owner decision, checked by ownerDecision, replaces the derived set). Other
// lines are free text.
export function parseSelectionRecord(text) {
  const lines = text.split('\n').map((l) => l.trim());
  const values = (tag) => lines.filter((l) => l.startsWith(`${tag}:`)).map((l) => l.slice(tag.length + 1).trim());
  const [bases, reviews] = [values('base'), values('review')];
  if (bases.length !== 1 || !/^[^\s-][^\s]*$/.test(bases[0])) return fail('the record needs exactly one "base: <ref>" line');
  if (reviews.length !== 1 || !['ok', 'add'].includes(reviews[0])) return fail('the record needs exactly one "review: ok" or "review: add" line');
  const adds = values('add').map((v) => /^(\S+)\s+#\s*(\S.*)$/.exec(v));
  if (adds.some((m) => m === null)) return fail('every "add:" line needs "<candidate> # <reason>"');
  if ((reviews[0] === 'add') !== (adds.length > 0)) return fail('"review: add" needs add lines and "review: ok" allows none');
  const keeps = values('keep').map((v) => /^(\S+)\s+#\s*(\S+):\s+(\S.*)$/.exec(v));
  if (keeps.some((m) => m === null)) return fail('every "keep:" line needs "<spec> # <changed path>: <behaviour>"');
  const scopes = values('scope').map((v) => /^(\S.*?)\s+#\s*(D-\d+)$/.exec(v));
  if (scopes.length > 1 || scopes.some((m) => m === null)) return fail('at most one "scope: <path or glob>... # D-NN" line');
  const patterns = scopes[0]?.[1].split(/\s+/) ?? [];
  if (patterns.some(unsafeAlways)) return fail('every scope pattern must be a repo-relative path');
  const additions = adds.map((m) => ({ file: m[1], reason: m[2] }));
  const kept = keeps.map((m) => ({ file: m[1], path: m[2], behaviour: m[3] }));
  return done(scopes.length === 0 ? { base: bases[0], additions, keeps: kept } : { base: bases[0], additions, keeps: kept, scope: { patterns, decision: scopes[0][2] } });
}

// A record's scope stands only on a decision the owner made: the ledger's last row for the id (.planning/DECISIONS.jsonl)
// is an active decision whose source starts with "owner" or the project's owner title (owner-chat, "<title>-answer", "<title> <date>").
// Any other source, a ruling included, is refused; so is a decision whose answer does not name the record (repo-relative)
// as a whole path ("x/rec.txt" is not named by "ax/rec.txt" or "x/rec.txt.bak").
export function ownerDecision(rows, id, record, title = 'owner') {
  const row = rows.findLast((r) => isPlainObject(r) && r.id === id);
  const owner = row?.kind === 'decision' && row.status === 'active' && new RegExp(`^(?:owner|${escapeRe(title)})(?:$|[-:\\s])`, 'i').test(String(row.source));
  const names = typeof record === 'string' && record !== '' && new RegExp(`(?<![\\w./-])${escapeRe(record)}(?![\\w./-])`).test(String(row?.answer));
  return owner && names ? done(id) : fail(`scope decision ${id} is not an active owner decision in the ledger naming ${record}`);
}

// "*" matches within one path segment; every pattern must match a candidate, so a typo cannot drop a spec unseen.
const globRe = (p) => new RegExp(`^${escapeRe(p).replace(/\\\*/g, '[^/]*')}$`);
function scopeFiles(scope, candidates) {
  if (!scope) return done(null);
  const matched = scope.patterns.map((p) => candidates.filter((c) => globRe(p).test(c)));
  const idle = scope.patterns.find((_, i) => matched[i].length === 0);
  return idle === undefined ? done(unique(matched.flat())) : fail(`scope pattern ${JSON.stringify(idle)} matches no candidate`);
}

// What runs: the selection (or the candidates a scope names instead) plus the review's additions, never every candidate
// (the whole suite runs only in the milestone gate). full: true (a harness or unmapped path with no bucket_files to widen
// to) runs the selection as it is. An empty run runs nothing: the caller must not start a UI command with no spec
// arguments, which would run every spec. A scope may also name candidates the diff did not select. dropped: the selected
// specs a scope does not run.
export function planRun({ selection, candidates, additions, scope = null }) {
  const unknown = additions.find((a) => !candidates.includes(a.file));
  if (unknown) return fail(`review addition ${JSON.stringify(unknown.file)} is not a known candidate`);
  const scoped = scopeFiles(scope, candidates);
  if (!scoped.ok) return scoped;
  const run = unique([...(scoped.value ?? selection.files), ...additions.map((a) => a.file)]);
  const dropped = selection.files.filter((f) => !run.includes(f));
  return done({ run, notRun: candidates.filter((c) => !run.includes(c) && !dropped.includes(c)), dropped, args: run });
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

const unsafeAlways = (p) => p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').includes('..');

// always_run is printed, so each entry must be a repo-relative path of a known candidate.
function checkAlwaysRun(always, known) {
  const bad = always.find((p) => unsafeAlways(p) || !known.has(p));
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

export function runAffected(key, base) {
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
  const all = [...tracked.value, ...untracked.value];
  const candidates = unique(all.filter((f) => config.value.filePattern.test(f)));
  const always = checkAlwaysRun(config.value.always, new Set(candidates));
  if (!always.ok) return always;
  const manifests = adaptersOfConfig(config.value).flatMap((a) => (a.manifest ? [a.manifest] : []));
  const harnessChange = (f) => {
    const manifest = manifests.find((m) => m.match.test(f));
    return !manifest || !pinOnlyAt(cwd, mergeBase.value.trim(), candidates, manifest, f);
  };
  const changed = [...diff.value, ...untracked.value].filter(harnessChange);
  const selection = selectAffected({ changed, all, config: config.value, graph: readGraph(cwd, all, config.value) });
  const head = gitRaw(['rev-parse', 'HEAD'], cwd);
  return selection.ok ? done({ selection: selection.value, candidates, changed, budget: config.value.budget, digest: configDigest(raw.value), head: head.ok ? head.value.trim() : null }) : selection;
}

export function main(key, argv) {
  const result = runAffected(key, argv[2]);
  if (!result.ok) {
    process.stderr.write(`affected-${key}: ${result.error}\n`);
    return 2;
  }
  process.stdout.write(`${JSON.stringify(result.value.selection)}\n`);
  return 0;
}
