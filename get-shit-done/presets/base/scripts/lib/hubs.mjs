// Accountable selection keys of derive (edge_kinds, max_depth, hub, hubs) and the top-level tiers: parsing, the depth-
// bounded importer walk and the hub test. All optional; absent they change nothing.
//   tiers                       { name: [candidate path] }: named smoke sets
//   derive.edge_kinds           { test_support: regex }: a changed path matching it selects only the candidates that import it directly
//   derive.max_depth            importer hops from a changed source file (a "part" edge is the same library: it costs no hop)
//   derive.hub                  { max_percent (default 25), smoke?: tier }: a path whose selection covers more of the candidates is a hub
//   derive.hubs                 [{ match: regex, smoke?: tier }]: declared hubs, always hubs
// A hub selects its tier plus the candidates that import it directly (and those naming its own route), not its reach.
import { done, fail } from './result.mjs';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const HUB_PERCENT = 25;
const EDGE_KIND_NAMES = ['test_support', 'endpoint', 'path', 'sql', 'http'];

export function parseTiers(raw, key) {
  if (raw === undefined) return done({});
  const ok = isPlainObject(raw) && Object.values(raw).every((v) => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string'));
  return ok ? done(raw) : fail(`${key}.tiers must map a tier name to a non-empty array of candidate paths`);
}

function regexOf(source, what) {
  if (typeof source !== 'string') return fail(`${what} must be a regex string`);
  try { return done(new RegExp(source)); } catch { return fail(`${what} is not a valid regex`); }
}

function parseHubs(raw, tiers, key) {
  const { hub, hubs = [] } = raw;
  const tierMissing = (name) => name !== undefined && !Object.hasOwn(tiers, name);
  if (hub !== undefined && (!isPlainObject(hub) || (hub.max_percent !== undefined && !(hub.max_percent > 0 && hub.max_percent <= 100)))) {
    return fail(`${key}.derive.hub must be { max_percent: 1..100, smoke?: tier }`);
  }
  if (!Array.isArray(hubs) || !hubs.every((h) => isPlainObject(h) && typeof h.match === 'string')) return fail(`${key}.derive.hubs must be an array of { match, smoke? }`);
  const unknown = [hub?.smoke, ...hubs.map((h) => h.smoke)].find(tierMissing);
  if (unknown !== undefined) return fail(`${key}.derive hub smoke tier ${JSON.stringify(unknown)} is not in ${key}.tiers`);
  const compiled = hubs.map((h) => regexOf(h.match, `${key}.derive.hubs.match`));
  const bad = compiled.find((c) => !c.ok);
  if (bad) return bad;
  return done({
    hub: hub === undefined ? null : { maxPercent: hub.max_percent ?? HUB_PERCENT, smoke: hub.smoke },
    hubs: hubs.map((h, i) => ({ re: compiled[i].value, smoke: h.smoke })),
  });
}

export function parseAccountable(raw, tiers, key) {
  const { edge_kinds: kinds = {}, max_depth: maxDepth } = raw;
  if (!isPlainObject(kinds) || !Object.keys(kinds).every((k) => EDGE_KIND_NAMES.includes(k))) return fail(`${key}.derive.edge_kinds supports only ${EDGE_KIND_NAMES.join(', ')}`);
  if (maxDepth !== undefined && !(Number.isInteger(maxDepth) && maxDepth >= 1)) return fail(`${key}.derive.max_depth must be an integer of 1 or more`);
  const testSupport = kinds.test_support === undefined ? done(null) : regexOf(kinds.test_support, `${key}.derive.edge_kinds.test_support`);
  const hubs = parseHubs(raw, tiers, key);
  const bad = [testSupport, hubs].find((x) => !x.ok);
  return bad ?? done({ testSupport: testSupport.value, maxDepth: maxDepth ?? Infinity, ...hubs.value });
}

// Every file from which start is reachable along reverse edges (importer lists) within maxDepth hops; enter() filters files.
export function boundedReach(start, reverse, { isPart, enter, maxDepth }) {
  const best = new Map([[start, 0]]);
  const queue = [start];
  while (queue.length > 0) { // style-gate:ignore the walk's own local map and queue
    const cur = queue.shift();
    for (const next of reverse.get(cur) ?? []) {
      const d = best.get(cur) + (isPart(next, cur) ? 0 : 1);
      if (d <= maxDepth && enter(next) && d < (best.get(next) ?? Infinity)) { best.set(next, d); queue.push(next); } // style-gate:ignore same
    }
  }
  return [...best.keys()];
}

// null when p is no hub; else the tier it selects (a declared hub's own, else hub.smoke) and why it is one.
export function hubOf(p, { count, total }, derive) {
  const declared = derive.hubs.find((h) => h.re.test(p));
  const percent = total === 0 ? 0 : (count / total) * 100;
  if (declared) return { declared: true, percent, tier: declared.smoke ?? derive.hub?.smoke };
  return derive.hub && percent > derive.hub.maxPercent ? { declared: false, percent, tier: derive.hub.smoke } : null;
}

// Every file reachable from start along edges, entering only files enter() accepts (start always).
export function closure(start, edges, enter = () => true) {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) { // style-gate:ignore the walk's own local set and queue
    for (const next of edges.get(queue.shift()) ?? []) {
      if (!seen.has(next) && enter(next)) { seen.add(next); queue.push(next); } // style-gate:ignore same
    }
  }
  return [...seen];
}
