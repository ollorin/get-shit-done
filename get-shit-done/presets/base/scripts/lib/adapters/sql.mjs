// SQL migrations: the schema-qualified objects a migration creates or changes (derive.migrations uses this).
import { done, fail, unique } from '../result.mjs';

// A migration's top-level statements, with dollar-quoted bodies, strings and comments blanked (one left-to-right scan).
const SQL_BLANK_RE = /\$(\w*)\$[\s\S]*?\$\1\$|'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g;
const SQL_INERT_RE = /^(?:begin|commit|end|start transaction|notify\b)/i;
const ID = '(?:"[^"]+"|\\w+)';
const SQL_OBJECT_RE = new RegExp(`^(?:${[
  'create(?: or replace)? (?:function|procedure|type|(?:materialized )?view|(?:unlogged )?table(?: if not exists)?)',
  'alter (?:function|procedure|type|materialized view|view|table)(?: if exists)?(?: only)?',
  'drop (?:function|procedure|type|materialized view|view|table)(?: if exists)?',
  `create (?:unique )?index(?: concurrently)?(?: if not exists)?(?: ${ID})? on(?: only)?`,
  `(?:create(?: or replace)?(?: constraint)?|alter|drop) (?:trigger|policy)(?: if exists)? ${ID} (?:(?:before|after|instead of) .+? )?on`,
  'comment on (?:function|table|column|view|type)',
  '(?:grant|revoke) .+? on(?: function| table| sequence| procedure| routine| type| domain)?',
  'insert into', 'update(?: only)?', 'delete from',
].join('|')}) ("?\\w+"?)(?:\\.("?\\w+"?))?`, 'i');
const unquote = (id) => id.replace(/"/g, '').toLowerCase();
// Objects a statement also touches beyond its target: a trigger's function, a source table, a foreign key's table.
const SQL_ALSO_RE = /\b(?:from|join|references|execute (?:function|procedure)) ("?\w+"?)\.("?\w+"?)/gi;
// After the target and its argument list: a comma starts a second target the statement pattern did not capture.
const listsMore = (rest) => /^\s*,/.test(rest.replace(/^\s*\((?:[^()]|\([^()]*\))*\)/, ''));

// The schema-qualified objects a migration creates or changes, or an error value naming the first statement it cannot
// place (an unqualified object, a DO block, any other statement kind): the caller widens on that.
const statementsOf = (text) => text.replace(SQL_BLANK_RE, (m) => (m.startsWith("'") ? "''" : ' '))
  .split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s !== '' && !SQL_INERT_RE.test(s));

export function sqlObjects(text) {
  if (typeof text !== 'string') return fail('migration text unreadable');
  const statements = statementsOf(text);
  const placed = statements.map((s) => ({ s, m: SQL_OBJECT_RE.exec(s) }));
  const unplaced = placed.find(({ s, m }) => m === null || m[2] === undefined || listsMore(s.slice(m[0].length)));
  if (unplaced) return fail(`statement "${unplaced.s.slice(0, 40)}" names no single schema-qualified object`);
  const also = placed.flatMap(({ s }) => [...s.matchAll(SQL_ALSO_RE)].map((a) => `${unquote(a[1])}.${unquote(a[2])}`));
  return placed.length === 0 ? fail('no statements') : done(unique([...placed.map(({ m }) => `${unquote(m[1])}.${unquote(m[2])}`), ...also]));
}

// edge_kinds.sql: the same statements, unqualified names allowed. Wide statements (a DO block, default privileges, extension,
// role, schema, a grant on all objects or on a schema) and any statement the pattern cannot place are an error value: the
// caller widens. value: { objects: names (schema-qualified when written so), writes: tables whose writers a trigger or a
// cascading foreign key reaches }.
const SQL_WIDE_RE = /^(?:do\b|alter default privileges|(?:create|alter|drop) (?:extension|role|user|schema|publication|subscription|database|system)\b|(?:grant|revoke) .+ (?:on all .+ in schema|on schema|in schema|on (?:language|database|tablespace|foreign|large|parameter))\b)/i;
const LOOSE_ALSO_RE = /\b(?:references|execute (?:function|procedure)|from|join) ("?\w+"?)(?:\.("?\w+"?))?/gi;
const NOT_OBJECTS = new Set(['select', 'lateral', 'only', 'unnest', 'values', 'generate_series']);
const TRIGGER_RE = /^(?:create(?: or replace)?(?: constraint)? trigger|alter trigger|drop trigger)\b/i;
// A table whose rules change (a constraint, a policy, a drop): the writers of the table are reached.
const TABLE_RULES_RE = /^(?:(?:alter|drop) table|(?:create|alter|drop) policy)\b/i;
const CASCADE_RE = /\breferences ("?\w+"?)(?:\.("?\w+"?))?.*?\bon (?:delete|update) (?:cascade|set null|set default)/gi;
const nameOf = (a, b) => (b === undefined ? unquote(a) : `${unquote(a)}.${unquote(b)}`);

export function sqlObjectsLoose(text) {
  if (typeof text !== 'string') return fail('migration text unreadable');
  const placed = statementsOf(text).map((s) => ({ s, m: SQL_OBJECT_RE.exec(s) }));
  const unplaced = placed.find(({ s, m }) => m === null || SQL_WIDE_RE.test(s) || listsMore(s.slice(m[0].length)));
  if (unplaced) return fail(`statement "${unplaced.s.slice(0, 40)}" is wide or names no single object`);
  if (placed.length === 0) return fail('no statements');
  const targets = placed.map(({ m }) => nameOf(m[1], m[2]));
  const also = placed.flatMap(({ s }) => [...s.matchAll(LOOSE_ALSO_RE)].map((a) => nameOf(a[1], a[2])).filter((n) => !NOT_OBJECTS.has(n)));
  const triggered = placed.filter(({ s }) => TRIGGER_RE.test(s)).map(({ m }) => unquote(m[2] ?? m[1]).split('.').pop());
  const ruled = placed.filter(({ s }) => TABLE_RULES_RE.test(s)).map(({ m }) => unquote(m[2] ?? m[1]));
  const cascaded = placed.flatMap(({ s }) => [...s.matchAll(CASCADE_RE)].map((a) => unquote(a[2] ?? a[1])));
  return done({ objects: unique([...targets, ...also]), writes: unique([...triggered, ...ruled, ...cascaded]) });
}

// The functions of the migration texts (Map or list of texts) whose dollar-quoted body writes one of the tables.
export function sqlWriters(texts, tables) {
  if (tables.length === 0) return [];
  const writes = new RegExp(`\\b(?:insert\\s+into|update|delete\\s+from|merge\\s+into|truncate(?:\\s+table)?)\\s+(?:only\\s+)?(?:"?\\w+"?\\.)?"?(?:${tables.join('|')})"?(?!\\w)`, 'i');
  const functions = [...texts.values()].filter((t) => typeof t === 'string')
    .flatMap((t) => [...t.matchAll(/create(?: or replace)? (?:function|procedure)\s+(?:"?\w+"?\.)?"?(\w+)"?[\s\S]*?\$(\w*)\$([\s\S]*?)\$\2\$/gi)]);
  return unique(functions.filter((f) => writes.test(f[3])).map((f) => f[1].toLowerCase()));
}

export const sqlAdapter = { id: 'sql', claims: () => false, edges: () => [], objects: sqlObjects };
