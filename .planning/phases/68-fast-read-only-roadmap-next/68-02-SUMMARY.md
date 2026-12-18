---
phase: 68-fast-read-only-roadmap-next
plan: 02
requirements: [MILE-54]
ui_qa_ran: false  # Infrastructure phase: no rendered files
---

# 68-02 Summary: resolve the store path once per process

## Result
- `resolveStorePath(cwd)` is memoized per `path.resolve(cwd)` (`get-shit-done/bin/state-store.js`, `storePaths` Map). Only successes are cached; the NOT_A_GIT_REPO refusal is thrown by `findStorePath` and never cached.
- Git spawns of one `roadmap next --start`: 5 phases = 4 total, 60 phases = 4 total (was 27 vs 247 before the fix). The `rev-parse --git-common-dir` count is 1 at both sizes.
- 60-phase `roadmap next` wall time: 4574 ms including fixture build (test diagnostic, `tests/roadmap-truth.test.js`).

## Test delta
- UPDATE `tests/roadmap-truth.test.js` spawn row: the `rev-parse` exclusion is removed; total spawns and the `rev-parse` count are asserted equal. Red before the fix (`247 !== 27`), green after.
- ADD `tests/store/store.test.js`: a refused directory is not cached (throws NOT_A_GIT_REPO, then resolves after `git init`). It passes on the pre-fix tree by design; it is a regression guard against caching refusals.

## Evidence
- `.tmp/68-02-red.log` (pre-fix red run), `.tmp/68-02-t1b.log` (targeted green), `.tmp/68-02-full.log` (`npm test`: 3501 pass, 0 fail).

## Open
- The caching-failure mutant (failure cached as `null`) was not run: the auto-mode check blocked the scratch-copy run, so the failure row's red-on-mutant proof is missing.

## Self-Check: PASSED
