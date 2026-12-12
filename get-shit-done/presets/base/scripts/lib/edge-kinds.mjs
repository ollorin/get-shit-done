// The test-side edge kinds of derive.edge_kinds beside test_support (hubs.mjs): endpoint, path and sql. Pure: texts in, files out.
//   endpoint { match: regex ($1 = the endpoint name, such as a function directory), patterns?: [regex with {name}], helpers?: regex }
//             a changed file matching match selects the candidates whose test side (the candidate plus the helper files it
//             imports: helpers, default edge_kinds.test_support) matches a pattern; default pattern "/{name}" not followed by a
//             name character
//   path      true | { listing?: regex, helpers?: regex }: a candidate's string literal naming a tracked file selects the
//             candidate when that file changes; one naming a directory selects it for every file of the directory when the test
//             side lists directories (listing), else only for the files whose bare name another literal names; a literal built
//             with ${} reaches every file of its static directory
//   sql       true (needs derive.migrations): see sql-edge.mjs
//   http      [{ call: regex ($1 = the callee endpoint name), in: glob of the caller sources }] (needs endpoint): a changed endpoint
//             also selects what the endpoints whose sources match a call regex naming it select (transitively, a self-call
//             excepted), the tests importing those sources included. A project without the key gets no http edge.
import path from 'node:path';
import { globRe } from './groups.mjs';
import { closure } from './hubs.mjs';
import { compile, done, escapeRe, fail, isPlainObject, isStrings, unique } from './result.mjs';

const DEFAULT_PATTERNS = ['/{name}(?![\\w-])'];
const DEFAULT_LISTING = 'readdir|readDir|walk|glob|ls-files|ls-tree|scandir|expandGlob';
const patternRe = (pattern, name) => new RegExp(pattern.replaceAll('{name}', escapeRe(name)));

function parseEndpoint(raw, key) {
  if (raw === undefined) return done(null);
  const what = `${key}.derive.edge_kinds.endpoint`;
  const { match, patterns = DEFAULT_PATTERNS, helpers } = isPlainObject(raw) ? raw : {};
  const m = compile(match, `${what}.match`);
  const h = helpers === undefined ? done(null) : compile(helpers, `${what}.helpers`);
  const bad = [m, h].find((x) => !x.ok);
  if (bad) return bad;
  if (new RegExp(`${m.value.source}|`).exec('').length < 2) return fail(`${what}.match needs a capture group for the name`);
  const patternsOk = isStrings(patterns) && patterns.length > 0 && patterns.every((p) => p.includes('{name}') && compile(patternRe(p, 'x').source, what).ok);
  return patternsOk ? done({ match: m.value, patterns, helpers: h.value }) : fail(`${what}.patterns must be regexes that each contain {name}`);
}

function parsePath(raw, key) {
  if (raw === undefined) return done(null);
  const what = `${key}.derive.edge_kinds.path`;
  const { listing = DEFAULT_LISTING, helpers } = isPlainObject(raw) ? raw : raw === true ? {} : { listing: 0 };
  const l = compile(listing, `${what}.listing`);
  const h = helpers === undefined ? done(null) : compile(helpers, `${what}.helpers`);
  return [l, h].find((x) => !x.ok) ?? done({ listing: l.value, helpers: h.value });
}

function parseHttp(raw, endpoint, key) {
  if (raw === undefined) return done(null);
  const what = `${key}.derive.edge_kinds.http`;
  const entries = Array.isArray(raw) && raw.length > 0 && raw.every((e) => isPlainObject(e) && typeof e.in === 'string' && e.in !== '') ? raw : null;
  if (entries === null) return fail(`${what} must be a non-empty array of { call, in }`);
  if (endpoint === null) return fail(`${what} needs ${key}.derive.edge_kinds.endpoint`);
  const calls = entries.map((e) => compile(e.call, `${what}.call`));
  const bad = calls.find((c) => !c.ok);
  if (bad) return bad;
  if (calls.some((c) => new RegExp(`${c.value.source}|`).exec('').length < 2)) return fail(`${what}.call needs a capture group for the callee name`);
  return done(entries.map((e, i) => ({ call: new RegExp(calls[i].value.source, 'g'), in: globRe(e.in) })));
}

export function parseEdgeKinds(kinds, key, hasMigrations) {
  const endpoint = parseEndpoint(kinds.endpoint, key);
  const pathKind = parsePath(kinds.path, key);
  const sql = kinds.sql === undefined || (kinds.sql === true && hasMigrations)
    ? done(kinds.sql === true) : fail(`${key}.derive.edge_kinds.sql must be true and needs ${key}.derive.migrations`);
  const http = endpoint.ok ? parseHttp(kinds.http, endpoint.value, key) : endpoint;
  return [endpoint, pathKind, sql, http].find((x) => !x.ok) ?? done({ endpoint: endpoint.value, path: pathKind.value, sql: sql.value, http: http.value });
}

// Per candidate, its test side: the files it imports through the helper files (the candidate itself always).
function sides(graph, known, helpers) {
  const enter = (f) => helpers?.test(f) ?? false;
  return new Map([...known].map((c) => [c, closure(c, graph.deps, enter).map((f) => [f, graph.texts.get(f) ?? ''])]));
}

const stringLiterals = (text) => [...text.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n]){1,200})\1/g)].map((m) => m[2]);
const dirnameExpr = /^\$\{[^}]*(?:dirname|__dirname|import\.meta\.url)[^}]*\}\//;

// The file or directory a literal of `file` names, or null; dynamic: the literal had a ${} part (its static directory).
function resolveLiteral(file, literal, tracked, dirs) {
  const dynamic = literal.replace(dirnameExpr, './').includes('${');
  const text = literal.replace(dirnameExpr, './');
  const stat = dynamic ? text.slice(0, text.indexOf('${')).replace(/[^/]*$/, '') : text;
  const rel = stat.startsWith('./') || stat.startsWith('../');
  const target = (rel ? path.posix.join(path.posix.dirname(file), stat) : stat).replace(/\/+$/, '');
  if (target === '' || target === '.' || /\s/.test(target)) return null;
  if (!dynamic && tracked.has(target)) return { file: target };
  return dirs.has(target) ? { dir: target, dynamic } : null;
}

// Map of tracked file to the candidates that read it by a path literal.
function pathIndex({ sideMap, all, listing }) {
  const tracked = new Set(all);
  const dirs = new Map();
  for (const f of all) {
    for (let d = path.posix.dirname(f); d !== '.' && d !== '/'; d = path.posix.dirname(d)) dirs.set(d, [...(dirs.get(d) ?? []), f]); // style-gate:ignore local index
  }
  const edges = [...sideMap].flatMap(([c, files]) => files.flatMap(([f, text]) => {
    const literals = stringLiterals(text);
    const names = new Set(literals);
    const listed = listing.test(text);
    return literals.map((l) => resolveLiteral(f, l, tracked, dirs)).filter((r) => r !== null).flatMap((r) => {
      if (r.file !== undefined) return [[r.file, c]];
      const under = dirs.get(r.dir);
      const named = (u) => names.has(path.posix.basename(u)) || names.has(path.posix.basename(u).replace(/\.[^.]*$/, ''));
      return (r.dynamic || listed ? under : under.filter(named)).map((u) => [u, c]);
    });
  }));
  return edges.reduce((acc, [file, c]) => acc.set(file, [...(acc.get(file) ?? []), c]), new Map());
}

// The source files that call, by an http edge, an endpoint a file of `files` belongs to (transitively): the callers of the callee.
function httpCallers({ http, endpoint, graph }, files) {
  const nameOf = (f) => endpoint.match.exec(f)?.[1];
  const callees = (f, text) => http.filter((e) => e.in.test(f)).flatMap((e) => [...text.matchAll(e.call)].map((m) => m[1]));
  const calls = [...graph.texts].map(([f, text]) => ({ f, own: nameOf(f), names: new Set(callees(f, text)) })).filter((c) => c.names.size > 0);
  const grow = (names, found) => {
    const fresh = calls.filter((c) => !found.has(c.f) && c.own !== undefined && ![...names].includes(c.own) && [...names].some((n) => c.names.has(n)));
    return fresh.length === 0 ? [...found] : grow(new Set([...names, ...fresh.map((c) => c.own)]), new Set([...found, ...fresh.map((c) => c.f)]));
  };
  return grow(new Set(files.map(nameOf).filter((n) => n !== undefined)), new Set()).sort();
}

// The selection functions of a graph: endpointSpecs(files), pathSpecs(files) and httpCallers(files); null kinds select nothing.
export function edgeSelectors({ kinds, graph, known, all, testSupport }) {
  const endpoint = kinds.endpoint;
  const pathKind = kinds.path;
  const endpointSides = endpoint ? sides(graph, known, endpoint.helpers ?? testSupport) : null;
  const pathSides = pathKind ? sides(graph, known, pathKind.helpers ?? testSupport) : null;
  const sideText = new Map(endpoint ? [...endpointSides].map(([c, fs]) => [c, fs.map(([, t]) => t).join('\n')]) : []);
  const index = pathKind ? pathIndex({ sideMap: pathSides, all, listing: pathKind.listing }) : new Map();
  return {
    endpointSpecs: (files) => {
      const names = endpoint ? unique(files.map((f) => endpoint.match.exec(f)?.[1]).filter((n) => n !== undefined)) : [];
      const res = names.flatMap((n) => endpoint.patterns.map((p) => patternRe(p, n)));
      return res.length === 0 ? [] : [...known].filter((c) => res.some((re) => re.test(sideText.get(c))));
    },
    httpCallers: (files) => (endpoint && kinds.http ? httpCallers({ http: kinds.http, endpoint, graph }, files) : []),
    pathSpecs: (files) => unique(files.flatMap((f) => index.get(f) ?? []).filter((c) => known.has(c))),
  };
}
export const NO_EDGES = { endpointSpecs: () => [], pathSpecs: () => [], httpCallers: () => [] };
