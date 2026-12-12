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
  '(?:grant|revoke) .+? on(?: function| table)?',
  'insert into', 'update(?: only)?', 'delete from',
].join('|')}) ("?\\w+"?)(?:\\.("?\\w+"?))?`, 'i');
const unquote = (id) => id.replace(/"/g, '').toLowerCase();
// Objects a statement also touches beyond its target: a trigger's function, a source table, a foreign key's table.
const SQL_ALSO_RE = /\b(?:from|join|references|execute (?:function|procedure)) ("?\w+"?)\.("?\w+"?)/gi;
// After the target and its argument list: a comma starts a second target the statement pattern did not capture.
const listsMore = (rest) => /^\s*,/.test(rest.replace(/^\s*\((?:[^()]|\([^()]*\))*\)/, ''));

// The schema-qualified objects a migration creates or changes, or an error value naming the first statement it cannot
// place (an unqualified object, a DO block, any other statement kind): the caller widens on that.
export function sqlObjects(text) {
  if (typeof text !== 'string') return fail('migration text unreadable');
  const statements = text.replace(SQL_BLANK_RE, (m) => (m.startsWith("'") ? "''" : ' '))
    .split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s !== '' && !SQL_INERT_RE.test(s));
  const placed = statements.map((s) => ({ s, m: SQL_OBJECT_RE.exec(s) }));
  const unplaced = placed.find(({ s, m }) => m === null || m[2] === undefined || listsMore(s.slice(m[0].length)));
  if (unplaced) return fail(`statement "${unplaced.s.slice(0, 40)}" names no single schema-qualified object`);
  const also = placed.flatMap(({ s }) => [...s.matchAll(SQL_ALSO_RE)].map((a) => `${unquote(a[1])}.${unquote(a[2])}`));
  return placed.length === 0 ? fail('no statements') : done(unique([...placed.map(({ m }) => `${unquote(m[1])}.${unquote(m[2])}`), ...also]));
}

export const sqlAdapter = { id: 'sql', claims: () => false, edges: () => [], objects: sqlObjects };
