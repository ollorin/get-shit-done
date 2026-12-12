// A source text counts as runtime-free only when every statement is a type statement (allowlist); anything else,
// including a statement this reader cannot classify, is runtime. Comments and string contents are stripped first.
const NOISE = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g;
const blank = (m) => (m.startsWith('/') ? ' ' : '""');

const TYPE_STATEMENT = /^(?:import\s+type\b|(?:export\s+)?(?:declare\b|interface\s+[\w$]|type\s+[\w$]+\s*[=<])|export\s+type\s*\{)/;
const TYPE_ONLY_EXPORT = /^export\s*\{([^}]*)\}(?:\s*from\s*"")?$/;

const typeOnlyExport = (s) => {
  const m = TYPE_ONLY_EXPORT.exec(s);
  return m !== null && m[1].split(',').map((x) => x.trim()).filter((x) => x !== '').every((x) => /^type\s/.test(x)) && m[1].trim() !== '';
};

const isTypeStatement = (s) => TYPE_STATEMENT.test(s) || typeOnlyExport(s);

const DEPTH = new Map([['{', 1], ['(', 1], ['[', 1], ['}', -1], [')', -1], [']', -1]]);

// Pieces at bracket depth 0, split on ";" and newline.
const pieces = (text) => {
  const end = [...text].reduce((st, ch) => {
    const depth = st.depth + (DEPTH.get(ch) ?? 0);
    const cut = st.depth === 0 && depth === 0 && (ch === ';' || ch === '\n');
    return cut ? { depth, cur: '', out: [...st.out, st.cur] } : { depth, cur: st.cur + ch, out: st.out };
  }, { depth: 0, cur: '', out: [] });
  return [...end.out, end.cur].map((p) => p.trim()).filter((p) => p !== '');
};

// A piece that continues the previous one (leading operator, or the previous ends in one) joins it.
const statements = (text) => pieces(text).reduce((acc, p) => {
  const prev = acc[acc.length - 1];
  const continues = prev !== undefined && (/^[|&.?:=<>,+*/%^~-]/.test(p) || /[=|&,<:?]$/.test(prev));
  return continues ? [...acc.slice(0, -1), `${prev} ${p}`] : [...acc, p];
}, []);

export const isTypesOnlyText = (text) => statements(text.replace(NOISE, blank)).every(isTypeStatement);
