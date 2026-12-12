// The sql edge kind (derive.edge_kinds.sql): which tests and handlers a changed migration reaches by the bare names it touches.
// A name is an object the migration creates or changes (schema-qualified or not) plus, for a trigger or a cascading foreign
// key, the functions of any migration that write the table. A name matches a test anywhere; a production file only inside
// a string literal outside a type or interface declaration (a generated types file names every object as a key).
import { sqlObjectsLoose, sqlWriters } from './adapters/sql.mjs';
import { sqlClosure } from './sql-closure.mjs';
import { done, escapeRe, unique } from './result.mjs';

const bare = (name) => name.slice(name.lastIndexOf('.') + 1);

const STRING = /(["'])(?:\\.|(?!\1)[^\\\n])*\1/y;
const REGEX = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y;
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};]|=>|(?<![\w$.])(?:return|typeof|case|in|of|void|delete|throw|new|yield|await|else|do))$/;
const regexAllowed = (text, i) => BEFORE_REGEX.test(text.slice(Math.max(0, i - 200), i).trimEnd());

// The index just past the template starting at `i`, or `i` when it is unterminated: a ${} expression may hold any literal,
// a backtick included, so it is walked by pastExpr rather than matched by a regex.
function pastTemplate(text, i) {
  const at = { j: i + 1 }; // style-gate:ignore the scan's own local cursor
  while (at.j < text.length) {
    const ch = text[at.j];
    if (ch === '`') return at.j + 1;
    const next = ch === '$' && text[at.j + 1] === '{' ? pastExpr(text, at.j + 2) : at.j + (ch === '\\' ? 2 : 1);
    if (next < 0) return i;
    at.j = next; // style-gate:ignore same
  }
  return i;
}

// The index just past the `}` closing a ${} expression whose body starts at `from`, or -1.
function pastExpr(text, from) {
  const at = { k: from, depth: 1 }; // style-gate:ignore the scan's own local state
  while (at.k < text.length) {
    const skipped = pastLiteral(text, at.k);
    if (skipped > at.k) { at.k = skipped; continue; } // style-gate:ignore same
    at.depth += text[at.k] === '{' ? 1 : text[at.k] === '}' ? -1 : 0; // style-gate:ignore same
    at.k += 1; // style-gate:ignore same
    if (at.depth === 0) return at.k;
  }
  return -1;
}

// The index just past the string, template, comment or regex literal starting at `i`, or `i` when none starts there: a brace inside one
// is no brace of the declaration. An unterminated block comment runs to the end of the text.
function pastLiteral(text, i) {
  const pair = text.slice(i, i + 2);
  if (pair === '//') return text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i);
  if (pair === '/*') return text.indexOf('*/', i + 2) < 0 ? text.length : text.indexOf('*/', i + 2) + 2;
  if (text[i] === '`') return pastTemplate(text, i);
  const sticky = { '"': STRING, "'": STRING }[text[i]] ?? (text[i] === '/' && regexAllowed(text, i) ? REGEX : null);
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

// The ranges of every string, template, comment and regex literal of the text, in order.
function literalRanges(text) {
  const out = [];
  const at = { i: 0 }; // style-gate:ignore the scan's own local cursor
  while (at.i < text.length) {
    const end = pastLiteral(text, at.i);
    if (end > at.i) out.push([at.i, end]); // style-gate:ignore the function's own local list
    at.i = Math.max(end, at.i + 1); // style-gate:ignore same
  }
  return out;
}

export function withoutTypeDecls(text) {
  const ranges = literalRanges(text);
  const inLiteral = (pos) => ranges.some(([a, b]) => pos >= a && pos < b);
  const decl = /(?:^|\n)[ \t]*(?:export\s+)?(?:declare\s+)?(?:interface|type)\s+\w+/g;
  const cuts = [];
  for (const m of text.matchAll(decl)) {
    if (inLiteral(m.index + m[0].length - 1)) continue;
    const end = declEnd(text, m.index + m[0].length);
    if (end > m.index && (cuts.length === 0 || m.index >= cuts[cuts.length - 1][1])) cuts.push([m.index, end]); // style-gate:ignore the function's own local list
  }
  return cuts.reduceRight((acc, [a, b]) => acc.slice(0, a) + '\n' + acc.slice(b), text);
}

// The text of every string and template literal (a quoted string is one line, a template may span lines, no length cap: a longer
// literal only adds matches); comments and regex literals are walked past, so a quote inside one pairs with nothing.
export const stringText = (text) => {
  const code = withoutTypeDecls(text);
  return literalRanges(code).filter(([a]) => ['"', "'", '`'].includes(code[a])).map(([a, b]) => code.slice(a + 1, b - 1)).join('\n');
};

// The names a changed migration reaches: result value { names, ... } or an error value (widen: an unplaced or wide statement).
export function sqlNames(text, migrationTexts) {
  const loose = sqlObjectsLoose(text);
  if (!loose.ok) return loose;
  const writers = sqlWriters(migrationTexts, loose.value.writes);
  return sqlClosure(migrationTexts, unique([...loose.value.objects, ...writers]));
}

// Per run (keyed by the texts map): each file's identifier set and string-literal text, built once however many names ask.
const indexes = new WeakMap();
const wordSet = (text) => new Set((text.match(/\w+/g) ?? []).map((w) => w.toLowerCase()));
const fileIndex = (texts, f, t) => {
  const perFile = indexes.get(texts) ?? indexes.set(texts, new Map()).get(texts);
  const hit = perFile.get(f);
  if (hit?.text === t) return hit;
  const entry = { text: t, raw: wordSet(t), literal: null, literalWords: null };
  perFile.set(f, entry); // style-gate:ignore the per-run index's own map
  return entry;
};
const literalOf = (entry) => {
  if (entry.literal === null) {
    entry.literal = stringText(entry.text); // style-gate:ignore lazy memo of the entry
    entry.literalWords = wordSet(entry.literal); // style-gate:ignore same
  }
  return entry;
};

// The graphed files (other than the migration) mentioning the object: a candidate or helper anywhere, a source in a string.
// A \w-only name is one lookup in the file's identifier set; any other name falls back to the boundary regex on the same text.
export function mentionsOf({ texts, name, self, skip, isCandidate, isMigration }) {
  const word = bare(name);
  const plain = /^\w+$/.test(word);
  const re = plain ? null : new RegExp(`(?<!\\w)${escapeRe(word)}(?!\\w)`, 'i');
  const key = word.toLowerCase();
  const hits = (f, t) => {
    const entry = fileIndex(texts, f, t);
    if (isCandidate(f)) return plain ? entry.raw.has(key) : re.test(entry.text);
    const lit = literalOf(entry);
    return plain ? lit.literalWords.has(key) : re.test(lit.literal);
  };
  return [...texts].filter(([f, t]) => f !== self && !skip(f) && !isMigration(f) && hits(f, t)).map(([f]) => f);
}
