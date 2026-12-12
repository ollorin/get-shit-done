// Groups of a selector config (stack.affected.<key>.groups: { name: [globs] }, smoke: [group names], always_run: [paths or globs]).
// "*" matches within one path segment, "**" across segments. Pure: nothing here throws or reads a file.
import { done, escapeRe, fail, isPlainObject, unique, unsafeAlways } from './result.mjs';

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const globRe = (glob) => new RegExp(`^${escapeRe(glob).replace(/\\\*\\\*/g, '\0').replace(/\\\*/g, '[^/]*').replace(/\0/g, '.*')}$`);
export const isGlob = (p) => p.includes('*');

export function parseGroups(raw, smoke, key) {
  if (raw === undefined) return smoke === undefined ? done({ groups: null, smoke: [] }) : fail(`${key}.smoke needs ${key}.groups`);
  const names = isPlainObject(raw) ? Object.keys(raw) : [];
  const valid = names.length > 0 && names.every((n) => NAME_RE.test(n) && Array.isArray(raw[n]) && raw[n].length > 0 && raw[n].every((g) => typeof g === 'string' && g !== '' && !unsafeAlways(g)));
  if (!valid) return fail(`${key}.groups must be { name: [globs] } with repo-relative globs`);
  const smokeNames = smoke ?? [];
  if (!Array.isArray(smokeNames) || !smokeNames.every((s) => names.includes(s))) return fail(`${key}.smoke must list names of ${key}.groups`);
  return done({ groups: new Map(names.map((n) => [n, raw[n].map(globRe)])), smoke: smokeNames });
}

export const expandAlways = (always, known) => unique(always.flatMap((p) => (isGlob(p) ? [...known].filter((f) => globRe(p).test(f)) : [p])));

const inGroup = (config, name, file) => config.groups.get(name).some((re) => re.test(file));

// The selection with the always_run and smoke files added apart from the diff's own files (counted in added, never in the
// budget), and the groups the files need. A full selection needs every group; smoke is added to a non-full selection of a diff.
export function withGroups({ config, known, full, changed, fromChanges }) {
  const names = [...config.groups.keys()];
  const own = new Set(fromChanges);
  const always = expandAlways(config.always, known).filter((f) => !own.has(f));
  const smoked = full || changed.length === 0 ? [] : [...known].filter((f) => config.smoke.some((s) => inGroup(config, s, f)) && !own.has(f) && !always.includes(f));
  const added = [...always.map((file) => ({ file, added_by: 'always_run' })), ...smoked.sort().map((file) => ({ file, added_by: 'smoke' }))];
  const files = unique([...fromChanges, ...added.map((a) => a.file)]);
  const needed = full ? names : names.filter((n) => files.some((f) => inGroup(config, n, f)));
  return { files, added, groups: { needed, ungrouped: files.filter((f) => !names.some((n) => inGroup(config, n, f))) } };
}
