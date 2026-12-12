// SQL text without its comments: a `--` line comment and a (nested) block comment become one space; a string literal, a quoted
// identifier and a dollar-quoted body are kept whole, so a `--`, `/*` or `;` inside one is no comment and a comment never hides or
// invents a definition. An unterminated quote runs to the end of the text (nothing after it is stripped).
const ESCAPED = /'(?:[^'\\]|\\[\s\S]|'')*'/y;
const STRING = /'(?:[^']|'')*'/y;
const IDENT = /"(?:[^"]|"")*"/y;
const DOLLAR = /\$([A-Za-z_]\w*)?\$/y;

const stickyAt = (re, text, i) => {
  re.lastIndex = i; // style-gate:ignore a module regex's own cursor, reset before every use
  return re.exec(text);
};

// The index just past the block comment starting at `i` (nesting counted), or the end of the text.
function pastBlock(text, i) {
  const at = { depth: 1, k: i + 2 }; // style-gate:ignore the scan's own local state
  while (at.k < text.length && at.depth > 0) {
    const pair = text.slice(at.k, at.k + 2);
    at.depth += pair === '/*' ? 1 : pair === '*/' ? -1 : 0; // style-gate:ignore same
    at.k += pair === '/*' || pair === '*/' ? 2 : 1; // style-gate:ignore same
  }
  return at.k;
}

// The index just past the comment starting at `i`, or `i` when none starts there.
function pastComment(text, i) {
  const pair = text.slice(i, i + 2);
  if (pair === '--') return text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i);
  return pair === '/*' ? pastBlock(text, i) : i;
}

// The index just past the quoted construct starting at `i`, or `i` when none starts there.
function pastQuoted(text, i) {
  const wordBefore = i > 0 && /\w/.test(text[i - 1]);
  const escape = text[i] === "'" && i > 0 && /[eE]/.test(text[i - 1]) && !(i > 1 && /\w/.test(text[i - 2]));
  const quote = text[i] === '"' ? IDENT : escape ? ESCAPED : text[i] === "'" ? STRING : null;
  if (quote !== null) {
    const m = stickyAt(quote, text, i);
    return m === null ? text.length : i + m[0].length;
  }
  const tag = text[i] === '$' && !wordBefore ? stickyAt(DOLLAR, text, i) : null;
  if (tag === null) return i;
  const close = text.indexOf(tag[0], i + tag[0].length);
  return close < 0 ? i : close + tag[0].length;
}

export function withoutSqlComments(text) {
  const special = /--|\/\*|'|"|\$/g;
  const parts = [];
  const at = { from: 0, i: 0 }; // style-gate:ignore the scan's own local cursor
  for (;;) {
    special.lastIndex = at.i;
    const m = special.exec(text);
    if (m === null) break;
    const comment = pastComment(text, m.index);
    const quoted = comment > m.index ? m.index : pastQuoted(text, m.index);
    if (comment > m.index) {
      parts.push(text.slice(at.from, m.index), ' '); // style-gate:ignore same
      at.from = comment; // style-gate:ignore same
    }
    at.i = Math.max(comment, quoted, m.index + 1); // style-gate:ignore same
  }
  return [...parts, text.slice(at.from)].join('');
}
