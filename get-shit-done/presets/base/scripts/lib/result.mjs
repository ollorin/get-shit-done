// Result values, list and path helpers shared by the selector and its language adapters.
export const fail = (error) => ({ ok: false, error });
export const done = (value) => ({ ok: true, value });
export const unique = (list) => [...new Set(list)].sort();
export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const unsafeAlways = (p) => p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.split('/').includes('..');
