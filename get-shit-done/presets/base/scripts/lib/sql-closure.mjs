// The SQL callers/writers closure of a changed migration (derive.edge_kinds.sql): the names it reaches plus every function,
// procedure, view or policy whose body names one of them (a fixpoint over all migrations, ending on cycles), the table of a policy
// naming one, and the tables a trigger function fires on with the writers of those tables. A body that cannot be read is an
// error value: the caller widens, with the reason.
import { sqlWriters } from './adapters/sql.mjs';
import { withoutSqlComments } from './sql-comments.mjs';
import { done, fail, unique } from './result.mjs';

const NAME = '(?:"?\\w+"?\\.)?"?(\\w+)"?';
const FUNCTION_RE = new RegExp(`create(?: or replace)? (?:function|procedure)\\s+${NAME}((?:(?!;)[\\s\\S])*?)(?:\\$(\\w*)\\$([\\s\\S]*?)\\$\\3\\$|\\bas\\s+'((?:[^']|'')*)')`, 'gi');
const FUNCTION_START_RE = /\bcreate(?: or replace)? (?:function|procedure)\s+(?:"?\w+"?\.)?"?(\w+)/i;
const BLANK_RE = /\$(\w*)\$[\s\S]*?\$\1\$|'(?:[^']|'')*'/g;
const TRIGGER_RE = new RegExp(`^create(?: or replace)?(?: constraint)? trigger "?\\w+"? .*? \\bon ${NAME} .*? execute (?:function|procedure) ${NAME}`, 'i');
const POLICY_RE = new RegExp(`^create policy ("[^"]+"|\\w+) on ${NAME}`, 'i');
const VIEW_RE = new RegExp(`^create(?: or replace)?(?: materialized)? view ${NAME}`, 'i');
const tokens = (text) => new Set(text.toLowerCase().match(/[a-z_][a-z0-9_$]*/g) ?? []);

// The definitions of one migration text, or an error value naming a function whose body is unreadable.
function definitionsOf(raw) {
  const text = withoutSqlComments(raw);
  const functions = [...text.matchAll(FUNCTION_RE)].map((m) => ({ kind: 'function', name: m[1].toLowerCase(), tokens: tokens(m[4] ?? m[5] ?? '') }));
  const rest = text.replace(FUNCTION_RE, ' ');
  const stray = FUNCTION_START_RE.exec(rest.replace(BLANK_RE, ' ').replace(/\$(\w*)\$/g, ' '));
  if (stray) return fail(`the body of function ${stray[1]} is unreadable (no dollar-quoted or quoted body)`);
  const statements = rest.replace(BLANK_RE, ' ').split(';').map((s) => s.replace(/\s+/g, ' ').trim());
  const others = statements.flatMap((s) => {
    const trigger = TRIGGER_RE.exec(s);
    const policy = POLICY_RE.exec(s);
    const view = VIEW_RE.exec(s);
    return [
      ...(trigger ? [{ kind: 'trigger', table: trigger[1].toLowerCase(), fn: trigger[2].toLowerCase() }] : []),
      ...(policy ? [{ kind: 'policy', name: policy[1].replace(/"/g, '').toLowerCase(), table: policy[2].toLowerCase(), tokens: tokens(s) }] : []),
      ...(view ? [{ kind: 'view', name: view[1].toLowerCase(), tokens: tokens(s) }] : []),
    ];
  });
  return done([...functions, ...others]);
}

const bare = (name) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

// names: the names a changed migration reaches; texts: Map of migration file to text (every migration, the changed one included).
export function sqlClosure(texts, names) {
  const all = [...texts.values()];
  if (all.some((t) => typeof t !== 'string')) return fail('a migration is unreadable: its definitions cannot be searched');
  const parsed = all.map(definitionsOf);
  const unreadable = parsed.find((p) => !p.ok);
  if (unreadable) return unreadable;
  const defs = parsed.flatMap((p) => p.value);
  const byToken = defs.filter((d) => d.tokens).reduce((acc, d) => [...d.tokens].reduce((m, t) => m.set(t, [...(m.get(t) ?? []), d]), acc), new Map());
  const firedBy = defs.filter((d) => d.kind === 'trigger').reduce((acc, d) => acc.set(d.fn, [...(acc.get(d.fn) ?? []), d.table]), new Map());
  const seen = new Set(names.map(bare)); // style-gate:ignore the fixpoint's own visited set
  const queue = [...seen]; // style-gate:ignore same
  while (queue.length > 0) {
    const n = queue.shift(); // style-gate:ignore same
    const tables = firedBy.get(n) ?? [];
    const reached = [
      ...(byToken.get(n) ?? []).flatMap((d) => (d.kind === 'policy' ? [d.name, d.table] : [d.name])),
      ...tables, ...sqlWriters(texts, tables),
    ].filter((x) => !seen.has(x));
    reached.forEach((x) => { seen.add(x); queue.push(x); }); // style-gate:ignore same
  }
  return done(unique([...names, ...seen]));
}
