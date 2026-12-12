// Result values, list and path helpers shared by the selector and its language adapters.
export const fail = (error) => ({ ok: false, error });
export const done = (value) => ({ ok: true, value });
export const unique = (list) => [...new Set(list)].sort();
export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const unsafeAlways = (p) => p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').includes('..');
export const isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');

export function compile(source, what) {
  if (typeof source !== 'string') return fail(`${what} must be a string`);
  try { return done(new RegExp(source)); } catch { return fail(`${what} is not a valid regex`); }
}

export function compileAll(sources, what) {
  const results = sources.map((s, i) => compile(s, `${what}[${i}]`));
  const bad = results.find((x) => !x.ok);
  return bad ?? done(results.map((x) => x.value));
}
