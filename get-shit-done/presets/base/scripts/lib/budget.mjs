// The selection budget (config key budget: { max_files (15), max_percent (15) }, both optional once the key is present).
// A run above the budget needs one "keep: <spec> # <changed path>: <behaviour>" line per spec above it, or an owner scope.
// A selection widened to every bucket (bucket_files) by harness (fallback or unmapped) paths needs one such line per widening
// path, not one per spec. Without bucket_files nothing widens (full: true selects only the mapped specs): one line per spec above.
// A keep line's spec and path are single tokens: a path with a space cannot be kept (the run is refused, fail closed).
// The UI run (run-selected-specs.mjs) and the test selection (affected-tests.mjs) are both checked, each against its own config key.
import { done, fail } from './result.mjs';

export function parseBudget(raw, key) {
  if (raw === undefined) return done(null);
  const { max_files: files = 15, max_percent: percent = 15 } = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const ok = raw !== null && typeof raw === 'object' && !Array.isArray(raw) && Number.isInteger(files) && files >= 1 && percent > 0 && percent <= 100;
  return ok ? done({ maxFiles: files, maxPercent: percent }) : fail(`${key}.budget must be { max_files: integer >= 1, max_percent: 1..100 }`);
}

const allowedRuns = (budget, candidates) => Math.min(budget.maxFiles, Math.max(1, Math.floor((budget.maxPercent / 100) * candidates)));

// run: the specs that will run; keeps: parsed keep lines; changed: the diff's paths; scoped: an owner scope decision stands.
// The value is the outcome the saved record prints; an error value refuses the run.
export function checkBudget({ run, candidates, budget, keeps, changed, scoped, widenedBy }) {
  if (!budget) return done({ outcome: 'no budget' });
  const allowed = allowedRuns(budget, candidates.length);
  const over = run.length - allowed;
  if (scoped) return done({ outcome: 'owner scope decision', allowed, run: run.length });
  if (over <= 0) return done({ outcome: 'within budget', allowed, run: run.length });
  const stray = keeps.find((k) => !run.includes(k.file) || !changed.includes(k.path));
  if (stray) return fail(`keep line for ${stray.file} # ${stray.path} names a spec that does not run or a path the diff did not change`);
  if (widenedBy !== undefined && widenedBy.length > 0) {
    const unkept = widenedBy.filter((w) => !keeps.some((k) => k.path === w));
    return unkept.length === 0
      ? done({ outcome: 'kept over budget (widened)', allowed, run: run.length, widenedBy })
      : fail(`${run.length} specs exceed the budget of ${allowed}: ${unkept.join(', ')} widen${unkept.length === 1 ? 's' : ''} the run; add one line "keep: <a run spec> # <path>: <behaviour>" for each`);
  }
  const kept = new Set(keeps.map((k) => k.file)).size;
  if (kept < over) {
    return fail(`${run.length} specs exceed the budget of ${allowed}: ${over} need a "keep: <spec> # <changed path>: <behaviour>" line (${kept} given); "review: ok" alone is refused`);
  }
  return done({ outcome: 'kept over budget', allowed, run: run.length, kept });
}

// The files a budget counts: the run without the always_run and smoke files a groups config adds apart (groups.mjs).
export const budgetedRun = (run, selection) => {
  const added = new Set((selection.added ?? []).map((a) => a.file));
  return run.filter((f) => !added.has(f));
};
