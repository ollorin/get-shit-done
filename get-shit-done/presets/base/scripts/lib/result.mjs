// Result values and list helpers shared by the selector and its language adapters.
export const fail = (error) => ({ ok: false, error });
export const done = (value) => ({ ok: true, value });
export const unique = (list) => [...new Set(list)].sort();
