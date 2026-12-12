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

// always_run entries: a path or glob (always added), or { when?: [globs of changed paths], when_group?: [group names], files: [paths or
// globs] }: added only when a changed path matches a when glob or a selected file belongs to a when_group group.
const isRule = (e) => isPlainObject(e) && Array.isArray(e.files) && e.files.length > 0
  && [e.files, e.when ?? [], e.when_group ?? []].every((l) => Array.isArray(l) && l.every((g) => typeof g === 'string' && g !== '' && !unsafeAlways(g)))
  && ((e.when?.length ?? 0) + (e.when_group?.length ?? 0)) > 0;

export function parseAlways(raw, key, groupNames) {
  if (!Array.isArray(raw) || !raw.every((e) => typeof e === 'string' || isRule(e))) {
    return fail(`${key}.always_run must be paths or { when?, when_group?, files } entries (files and at least one trigger non-empty)`);
  }
  const rules = raw.filter((e) => typeof e !== 'string');
  const unknown = rules.flatMap((r) => r.when_group ?? []).find((n) => !groupNames.includes(n));
  if (unknown !== undefined) return fail(`${key}.always_run when_group ${JSON.stringify(unknown)} is not a name of ${key}.groups`);
  return done({ plain: raw.filter((e) => typeof e === 'string'), when: rules.map((r) => ({ when: (r.when ?? []).map(globRe), whenGroup: r.when_group ?? [], files: r.files })) });
}

const inGroup = (config, name, file) => config.groups.get(name).some((re) => re.test(file));

// The files of the always_run rules a changed path (when) or a selected file (when_group) triggers.
export const conditionalFiles = (rules, { changed, files, known, inGroupOf }) => unique(rules
  .filter((r) => r.when.some((re) => changed.some((p) => re.test(p))) || r.whenGroup.some((n) => files.some((f) => inGroupOf(n, f))))
  .flatMap((r) => expandAlways(r.files, known)));

// The selection with the always_run and smoke files added apart from the diff's own files (counted in added, never in the
// budget), and the groups the files need. A full selection needs every group; smoke is added to a non-full selection of a diff.
export function withGroups({ config, known, full, changed, fromChanges }) {
  const conditional = conditionalFiles(config.alwaysWhen, { changed, files: fromChanges, known, inGroupOf: (n, f) => inGroup(config, n, f) });
  const names = [...config.groups.keys()];
  const own = new Set(fromChanges);
  const always = unique([...expandAlways(config.always, known), ...conditional]).filter((f) => !own.has(f));
  const smoked = full || changed.length === 0 ? [] : [...known].filter((f) => config.smoke.some((s) => inGroup(config, s, f)) && !own.has(f) && !always.includes(f));
  const added = [...always.map((file) => ({ file, added_by: 'always_run' })), ...smoked.sort().map((file) => ({ file, added_by: 'smoke' }))];
  const files = unique([...fromChanges, ...added.map((a) => a.file)]);
  const needed = full ? names : names.filter((n) => files.some((f) => inGroup(config, n, f)));
  return { files, added, groups: { needed, ungrouped: files.filter((f) => !names.some((n) => inGroup(config, n, f))) } };
}
