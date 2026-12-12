// The selector config of stack.affected.<key>: parsing and validation (the keys are described in affected.mjs).
// Failures are { ok: false, error } values; nothing here throws.
import { adapterIds, adaptersOf, DEFAULT_ADAPTERS } from './adapters/index.mjs';
import { parseBudget } from './budget.mjs';
import { parseCost } from './cost.mjs';
import { parseEdgeKinds } from './edge-kinds.mjs';
import { parseAlways, parseGroups } from './groups.mjs';
import { parseAccountable, parseTiers } from './hubs.mjs';
import { compile, compileAll, done, fail, isPlainObject, isStrings } from './result.mjs';

// A bucket name reaches a shell as --bucket=<name>: a positive rule, no separators or metacharacters.
const BUCKET_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const isEntry = (m) => {
  if (!m || typeof m.match !== 'string') return false;
  const { files = [], buckets = [] } = m;
  return isStrings(files) && isStrings(buckets) && files.length + buckets.length > 0;
};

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
  const edges = parseEdgeKinds(raw.edge_kinds ?? {}, key, m.ok && m.value !== null);
  const bad = [s, r, m, h, accountable, edges].find((x) => !x.ok);
  return bad ?? done({ sources: s.value, routes: r.value, edges: edges.value, aliases: Object.entries(aliases), migrations: m.value, harnessText: h.value, routesInText, adapters: adaptersOf(adapters), ...accountable.value });
}

export function parseSelectorConfig(raw, key) {
  if (!isPlainObject(raw)) return fail(`${key} is not configured`);
  const { file_pattern: pattern, always_run: alwaysRaw = [], fallback = [], ignore = [], map = [], kind = 'unit' } = raw;
  if (!Array.isArray(alwaysRaw) || !isStrings(fallback) || !isStrings(ignore)) {
    return fail(`${key}.always_run, ${key}.fallback and ${key}.ignore must be arrays of strings`);
  }
  if (!['unit', 'integration'].includes(kind)) return fail(`${key}.kind must be "unit" or "integration"`);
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
  const grouping = parseGroups(raw.groups, raw.smoke, key);
  const tiers = parseTiers(raw.tiers, key);
  const derive = bucketFiles.ok && tiers.ok ? parseDerive(raw.derive, key, bucketFiles.value, tiers.value) : bucketFiles;
  const groupNames = grouping.ok && grouping.value.groups ? [...grouping.value.groups.keys()] : [];
  const always = parseAlways(alwaysRaw, key, groupNames);
  const cost = parseCost(raw.cost, key, groupNames);
  const bad = [filePattern, fallbackRes, ignoreRes, mapRes, bucketFiles, tiers, budget, grouping, derive, always, cost].find((r) => !r.ok);
  if (bad) return bad;
  const integration = kind === 'integration';
  return done({
    filePattern: filePattern.value,
    integration,
    cost: cost.value,
    always: always.value.plain,
    alwaysWhen: always.value.when,
    fallback: fallbackRes.value,
    ignore: ignoreRes.value,
    map: map.map((m, i) => ({ re: mapRes.value[i], files: m.files ?? [], buckets: m.buckets ?? [] })),
    bucketFiles: bucketFiles.value,
    derive: derive.value !== null && integration ? { ...derive.value, maxDepth: Infinity } : derive.value,
    tiers: tiers.value,
    budget: budget.value,
    groups: grouping.value.groups,
    smoke: grouping.value.smoke,
    explain: budget.value !== null || integration || cost.value !== null || (derive.value !== null && (derive.value.testSupport !== null || derive.value.maxDepth < Infinity || derive.value.hub !== null || derive.value.hubs.length > 0)),
  });
}
