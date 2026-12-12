// Import aliases the project's own files declare, read for the ts adapter where derive is on: Deno `imports` and `scopes`
// (deno.json, deno.jsonc and the importMap file it names; the nearest config up from the importing file), tsconfig/jsconfig
// `compilerOptions.paths` + `baseUrl` (nearest config, following relative `extends`; package `extends` is skipped), and package.json
// `workspaces` (package name to its directory). Order of power: derive.aliases of the selector config, then these (ts.mjs).
// An unreadable or invalid file is one stderr line and yields no entries: a selection never gets smaller than without this reader.
import path from 'node:path';
import { done, fail } from '../result.mjs';

const P = path.posix;
const TOKENS = /"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
const TRAILING_COMMA = /"(?:[^"\\]|\\.)*"|,(\s*[}\]])/g;
const REMOTE = /^[a-z][a-z0-9+.-]*:/i;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function parseJsonc(text) {
  const bare = text.replace(TOKENS, (m) => (m.startsWith('"') ? m : '')).replace(TRAILING_COMMA, (m, close) => (close === undefined ? m : close));
  try {
    const parsed = JSON.parse(bare);
    return isObject(parsed) ? done(parsed) : fail('not a JSON object');
  } catch { return fail('invalid JSON'); }
}

const dirOf = (file) => (P.dirname(file) === '.' ? '' : P.dirname(file));
const joined = (base, rel) => P.normalize(P.join(base, rel)).replace(/^\.\/?$/, '').replace(/(.)\/$/, '$1');
// Alias entry [prefix, dir]: a prefix ending in "/" keeps a "/" on its directory; a remote target (npm:, jsr:, https:) has none.
const entry = (key, value, base) => {
  if (typeof value !== 'string' || REMOTE.test(value)) return [];
  const dir = joined(base, value);
  return [[key, value.endsWith('/') && dir !== '' ? `${dir}/` : dir]];
};
const entriesOf = (map, base) => (isObject(map) ? Object.entries(map).flatMap(([k, v]) => entry(k, v, base)) : []);

function upFrom(file, names, files) {
  const dirs = file.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, parts.length - i).join('/'));
  return [...dirs, ''].flatMap((d) => names.map((n) => P.join(d, n))).find((f) => files.has(f));
}

const globRe = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]+').replace(/\0/g, '.*')}$`);

export function autoAliases(files, read, warn = (line) => process.stderr.write(`${line}\n`)) {
  const cache = new Map();
  const load = (file) => {
    if (!cache.has(file)) {
      const text = files.has(file) ? read(file) : null;
      const parsed = text === null || text === undefined ? fail('unreadable') : parseJsonc(text);
      if (!parsed.ok) warn(`affected: alias config ${file} ignored: ${parsed.error}`);
      cache.set(file, parsed.ok ? parsed.value : null); // style-gate:ignore memo of a parsed file
    }
    return cache.get(file);
  };

  const denoOf = (file) => {
    const conf = load(file);
    if (conf === null) return { imports: [], scopes: [] };
    const mapFile = typeof conf.importMap === 'string' && !REMOTE.test(conf.importMap) ? joined(dirOf(file), conf.importMap) : null;
    const map = mapFile === null ? null : load(mapFile);
    const sources = [[conf, dirOf(file)], ...(map === null ? [] : [[map, dirOf(mapFile)]])];
    return {
      imports: sources.flatMap(([c, base]) => entriesOf(c.imports, base)),
      scopes: sources.flatMap(([c, base]) => (isObject(c.scopes) ? Object.entries(c.scopes).map(([k, m]) => ({ dir: `${joined(base, k)}/`, entries: entriesOf(m, base) })) : []))
        .sort((a, b) => b.dir.length - a.dir.length),
    };
  };
  const denoFor = (file) => {
    const conf = upFrom(file, ['deno.json', 'deno.jsonc'], files);
    if (conf === undefined) return [];
    const { imports, scopes } = denoOf(conf);
    return [...scopes.filter((s) => file.startsWith(s.dir)).flatMap((s) => s.entries), ...imports];
  };

  const pathEntries = (paths, base) => (isObject(paths) ? Object.entries(paths).flatMap(([k, v]) => {
    const target = Array.isArray(v) ? v[0] : undefined;
    const star = (s) => typeof s === 'string' && s.endsWith('*') && s.indexOf('*') === s.length - 1;
    if (star(k) && star(target)) return entry(k.slice(0, -1), target.slice(0, -1), base);
    return !k.includes('*') && typeof target === 'string' && !target.includes('*') ? entry(k, target, base) : [];
  }) : []);
  // { baseUrl, entries } of a tsconfig after its extends chain; a missing target or a cycle is a warning and an empty parent.
  const tsOf = (file, seen = []) => {
    const conf = load(file);
    if (conf === null || seen.includes(file)) return { baseUrl: undefined, entries: [] };
    const parents = [conf.extends].flat().filter((e) => typeof e === 'string' && (e.startsWith('./') || e.startsWith('../')))
      .map((e) => joined(dirOf(file), e.endsWith('.json') ? e : `${e}.json`))
      .map((target) => {
        if (files.has(target)) return tsOf(target, [...seen, file]);
        warn(`affected: alias config ${file} ignored: extends target ${target} missing`);
        return { baseUrl: undefined, entries: [] };
      });
    const inherited = parents.reduce((acc, p) => ({ baseUrl: p.baseUrl ?? acc.baseUrl, entries: p.entries.length > 0 ? p.entries : acc.entries }), { baseUrl: undefined, entries: [] });
    const options = isObject(conf.compilerOptions) ? conf.compilerOptions : {};
    const baseUrl = typeof options.baseUrl === 'string' ? joined(dirOf(file), options.baseUrl) : inherited.baseUrl;
    return { baseUrl, entries: options.paths === undefined ? inherited.entries : pathEntries(options.paths, baseUrl ?? dirOf(file)) };
  };
  const tsFor = (file) => {
    const conf = upFrom(file, ['tsconfig.json', 'jsconfig.json'], files);
    return conf === undefined ? [] : tsOf(conf).entries;
  };

  const packageFiles = [...files].filter((f) => P.basename(f) === 'package.json');
  const patternsOf = (conf) => [isObject(conf) ? [conf.workspaces].flat() : [], isObject(conf?.workspaces) ? conf.workspaces.packages : []].flat();
  const workspaces = packageFiles.flatMap((root) => patternsOf(load(root))
    .filter((p) => typeof p === 'string' && !p.startsWith('!'))
    .map((p) => globRe(joined(dirOf(root), p).replace(/\/$/, '')))
    .flatMap((re) => packageFiles.filter((f) => f !== root && re.test(dirOf(f)))))
    .flatMap((f) => (typeof load(f)?.name === 'string' ? [[load(f).name, dirOf(f)]] : []));

  return (file) => [...denoFor(file), ...tsFor(file), ...workspaces];
}
