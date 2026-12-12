// The sql edge kind (derive.edge_kinds.sql): which tests and handlers a changed migration reaches by the bare names it touches.
// A name is an object the migration creates or changes (schema-qualified or not) plus, for a trigger or a cascading foreign
// key, the functions of any migration that write the table. A name matches a test anywhere; a production file only inside
// a string literal outside a type or interface declaration (a generated types file names every object as a key).
import { sqlObjectsLoose, sqlWriters } from './adapters/sql.mjs';
import { sqlClosure } from './sql-closure.mjs';
import { done, escapeRe, unique } from './result.mjs';

const bare = (name) => name.slice(name.lastIndexOf('.') + 1);

const STRING = /(["'])(?:\\.|(?!\1)[^\\\n])*\1/y;
const TEMPLATE = /`(?:\\[\s\S]|[^`\\])*`/y;
const REGEX = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y;
const before = (text, i) => text.slice(Math.max(0, i - 200), i).trimEnd().slice(-1);

// The index just past the string, template, comment or regex literal starting at `i`, or `i` when none starts there: a brace inside one
// is no brace of the declaration. An unterminated block comment runs to the end of the text.
function pastLiteral(text, i) {
  const pair = text.slice(i, i + 2);
  if (pair === '//') return text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i);
  if (pair === '/*') return text.indexOf('*/', i + 2) < 0 ? text.length : text.indexOf('*/', i + 2) + 2;
  const sticky = { '"': STRING, "'": STRING, '`': TEMPLATE }[text[i]] ?? (text[i] === '/' && (before(text, i) === '' || '(,=:[!&|?{};'.includes(before(text, i))) ? REGEX : null);
  if (sticky === null) return i;
  sticky.lastIndex = i; // style-gate:ignore a module regex's own cursor, reset before every use
  const m = sticky.exec(text);
  return m === null ? i : i + m[0].length;
}

// The end of the type or interface declaration starting at `from`, or -1 when none can be found (nothing is then stripped, so the
// mention scan keeps every string after it: an unplaced end can only add files).
function declEnd(text, from) {
  const state = { depth: 0, alias: false }; // style-gate:ignore the scan's own local state
  for (let i = from; i < text.length; i += 1) { // style-gate:ignore loop counter of a scan over a whole file
    const skipped = pastLiteral(text, i);
    if (skipped > i) { i = skipped - 1; continue; } // style-gate:ignore same
    const ch = text[i];
    if ('{(['.includes(ch)) state.depth += 1; // style-gate:ignore same
    if ('})]'.includes(ch)) state.depth -= 1; // style-gate:ignore same
    if (ch === '=' && state.depth === 0) state.alias = true; // style-gate:ignore same
    const lineEnd = ch === '\n' && state.alias && !/[=|&,<(]\s*$/.test(text.slice(from, i)) && !/^\s*[|&]/.test(text.slice(i));
    if (state.depth === 0 && (ch === ';' || (ch === '}' && !state.alias) || lineEnd)) return ch === '\n' ? i : i + 1;
    if (state.depth < 0) return -1;
  }
  return -1;
}

export function withoutTypeDecls(text) {
  const decl = /(?:^|\n)[ \t]*(?:export\s+)?(?:declare\s+)?(?:interface|type)\s+\w+/g;
  const cuts = [];
  for (const m of text.matchAll(decl)) {
    const end = declEnd(text, m.index + m[0].length);
    if (end > m.index && (cuts.length === 0 || m.index >= cuts[cuts.length - 1][1])) cuts.push([m.index, end]); // style-gate:ignore the function's own local list
  }
  return cuts.reduceRight((acc, [a, b]) => acc.slice(0, a) + '\n' + acc.slice(b), text);
}

// A quoted string is one line; a template may span lines; no length cap (a longer literal only adds matches).
const LITERAL_RE = /(['"])((?:\\.|(?!\1)[^\\\n])*)\1|`((?:\\[\s\S]|[^`\\])*)`/g;
export const stringText = (text) => [...withoutTypeDecls(text).matchAll(LITERAL_RE)].map((m) => m[2] ?? m[3]).join('\n');

// The names a changed migration reaches: result value { names, ... } or an error value (widen: an unplaced or wide statement).
export function sqlNames(text, migrationTexts) {
  const loose = sqlObjectsLoose(text);
  if (!loose.ok) return loose;
  const writers = sqlWriters(migrationTexts, loose.value.writes);
  return sqlClosure(migrationTexts, unique([...loose.value.objects, ...writers]));
}

// The graphed files (other than the migration) mentioning the object: a candidate or helper anywhere, a source in a string.
export function mentionsOf({ texts, name, self, skip, isCandidate, isMigration }) {
  const re = new RegExp(`(?<!\\w)${escapeRe(bare(name))}(?!\\w)`, 'i');
  return [...texts].filter(([f, t]) => f !== self && !skip(f) && !isMigration(f) && re.test(isCandidate(f) ? t : stringText(t))).map(([f]) => f);
}
