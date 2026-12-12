// The cost rule of a selector config (stack.affected.<key>.cost), the one switch from a file selection to the full suite:
//   full_run_seconds      the wall seconds of the full run; a selection estimated at or above it becomes the full suite
//   default_file_seconds  seconds of a selected file no files entry names (required: an unknown cost is never zero)
//   files                 optional { glob: seconds }: the first matching glob gives a file's seconds
//   groups                optional { group name: seconds }: overhead per group the selection needs (needs groups)
// No cost key: the rule is off. The estimate is a sum of configured numbers; the code holds no default seconds.
import { globRe } from './groups.mjs';
import { done, fail, isPlainObject } from './result.mjs';

const isSeconds = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function parseCost(raw, key, groupNames) {
  if (raw === undefined) return done(null);
  const what = `${key}.cost`;
  const { full_run_seconds: limit, default_file_seconds: fallback, files = {}, groups = {} } = isPlainObject(raw) ? raw : {};
  const ok = isPlainObject(raw) && isSeconds(limit) && limit > 0 && isSeconds(fallback) && isPlainObject(files) && isPlainObject(groups)
    && Object.values(files).every(isSeconds) && Object.values(groups).every(isSeconds);
  if (!ok) return fail(`${what} must be { full_run_seconds: > 0, default_file_seconds: >= 0, files?: { glob: seconds }, groups?: { name: seconds } }`);
  const unknown = Object.keys(groups).find((n) => !groupNames.includes(n));
  if (unknown !== undefined) return fail(`${what}.groups ${JSON.stringify(unknown)} is not a name of ${key}.groups`);
  return done({ limit, fallback, files: Object.entries(files).map(([g, s]) => [globRe(g), s]), groups: new Map(Object.entries(groups)) });
}

// The estimated seconds of running `files` with the groups `needed`.
export const estimateSeconds = (cost, files, needed) => files.reduce((sum, f) => sum + (cost.files.find(([re]) => re.test(f))?.[1] ?? cost.fallback), 0)
  + needed.reduce((sum, n) => sum + (cost.groups.get(n) ?? 0), 0);
