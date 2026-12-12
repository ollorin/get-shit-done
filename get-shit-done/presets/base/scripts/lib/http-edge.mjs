// The http edge kind (derive.edge_kinds.http, see edge-kinds.mjs): which source files call a changed endpoint by URL.
// A call is a match of `call` in the file's text after one level of constants is resolved (`const X = 'b'` fills `${X}`). A
// URL built from anything else (`${pick()}`) calls every endpoint. A caller that is no endpoint (a shared lib) belongs to every
// endpoint that imports it, transitively. A migration an entry's `in` matches that calls a changed endpoint (pg_net, cron) is
// not an edge: it makes the selection wide (the SQL function holding the call is not traced to its tests).
import { closure } from './hubs.mjs';
import { unique } from './result.mjs';

const CONST_RE = /\b(?:const|let|var)\s+(\w+)\s*(?::\s*\w+\s*)?=\s*(['"`])((?:(?!\2)[^\\\n$])*)\2/g;
const ANY = '*';

const resolved = (text) => {
  const consts = new Map([...text.matchAll(CONST_RE)].map((m) => [m[1], m[3]]));
  return text.replace(/\$\{\s*(\w+)\s*\}/g, (whole, name) => consts.get(name) ?? whole);
};

// The part of a call regex before its first capture group, or null when it has none.
export function callPrefix(source) {
  const at = [...source].reduce((acc, ch, i) => {
    if (acc.found !== undefined || acc.skip) return { ...acc, skip: false };
    if (ch === '\\') return { ...acc, skip: true };
    if (ch === '[') return { ...acc, cls: true };
    if (ch === ']') return { ...acc, cls: false };
    return ch === '(' && !acc.cls && source[i + 1] !== '?' ? { ...acc, found: i } : acc;
  }, { cls: false, skip: false, found: undefined });
  return at.found === undefined ? null : source.slice(0, at.found);
}

// The callee names the text calls under the entries whose `in` matches the file; ANY for a URL with an unresolved ${} part.
const calledBy = (http, file, text) => {
  const seen = resolved(text);
  return new Set(http.filter((e) => e.in.test(file)).flatMap((e) => [
    ...[...seen.matchAll(e.call)].map((m) => m[1]),
    ...(e.open?.test(seen) ? [ANY] : []),
  ]));
};

const reverseOf = (deps) => [...deps].reduce((acc, [f, ds]) => ds.reduce((m, d) => m.set(d, [...(m.get(d) ?? []), f]), acc), new Map());

export function httpIndex({ http, endpoint, graph }) {
  const nameOf = (f) => endpoint.match.exec(f)?.[1];
  const reverse = reverseOf(graph.deps);
  const owners = (f) => unique(closure(f, reverse).map(nameOf).filter((n) => n !== undefined));
  const calls = [...graph.texts].map(([f, text]) => ({ f, owners: owners(f), names: calledBy(http, f, text) })).filter((c) => c.names.size > 0 && c.owners.length > 0);
  const migrationCalls = [...(graph.sql ?? [])].filter(([, t]) => typeof t === 'string').map(([f, t]) => ({ f, names: calledBy(http, f, t) })).filter((c) => c.names.size > 0);
  // The callers of the endpoints `files` belong to, and every endpoint name reached (the files' own, then each caller's owners).
  const reach = (files) => {
    const found = new Set(); // style-gate:ignore the fixpoint's own local sets
    const names = new Set(files.map(nameOf).filter((n) => n !== undefined)); // style-gate:ignore same
    for (let grew = true; grew;) { // style-gate:ignore same
      const fresh = calls.filter((c) => !found.has(c.f) && c.owners.some((o) => !names.has(o)) && (c.names.has(ANY) || [...names].some((n) => c.names.has(n))));
      grew = fresh.length > 0;
      fresh.forEach((c) => { found.add(c.f); c.owners.forEach((o) => names.add(o)); }); // style-gate:ignore same
    }
    return { callers: [...found].sort(), names: [...names] };
  };
  const wideBy = (files) => {
    const { names } = reach(files);
    return migrationCalls.filter((c) => c.names.has(ANY) || names.some((n) => c.names.has(n))).map((c) => c.f).sort();
  };
  return { callers: (files) => reach(files).callers, wideBy };
}
