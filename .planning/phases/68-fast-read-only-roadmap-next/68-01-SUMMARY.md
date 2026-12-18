# Phase 68 Plan 01: One git log per roadmap next, read-only bare probe, --start logs once

**readLog caches one full `git log HEAD` per process, `roadmap next` writes only under `--start`, and execute-roadmap.md passes `--start`.**

requirements-completed: [MILE-54, MILE-55]

## Commits

- `7ceea0fe` perf(68-01): one cached git log per process (review-gate.js, roadmap-truth test)
- `439b0355` fix(68-01): bare roadmap next is a read-only probe (gsd-tools.js, fix-round-16, fix-round-6, dispatcher-dry-run)
- `0d8324c8` docs(68-01): execute-roadmap runs `roadmap next --start` (execute-roadmap.md, wiring test)

## Measurements

- `git log HEAD` spawns for `roadmap next --start`, 5 phases vs 60 phases: 1 and 1. The plan-time base was 9 on the 5-phase fixture (red before the change, asserted by the new test).
- The 60-phase run took 10.3 s, measured inside the test and including fixture creation (57 commits). The `roadmap next` call alone was not timed separately.
- Net product lines: +11 (gsd-tools.js +4/-2, review-gate.js +16/-7, execute-roadmap.md +2/-2 is net 0).

## Self-Check Evidence

- `npm test` from PROJECT_ROOT: `# pass 3451`, `# fail 0`, exit 0 (log `.tmp/68-01-full.log`, not committed).
- Targeted suites after each task: fix-round-16 21/0; the roadmap group (fix-round-6/7/2, dispatcher-dry-run, roadmap-truth, lettered-phase-ids, outcome-cli, roadmap-dispatch, plan-stamp) 146/0.
- Red before the change, observed: the spawn-count test (`log HEAD` = 9 on the 5-phase fixture).
- Not captured: a separate red run of the bare-probe test on unchanged code, and the mutant runs (flag removed from gsd-tools.js, execute-roadmap.md line 119 without `--start`). These are unproven here.

## Deviations

- [Rule 3 - Blocking] The worktree had no `node_modules`, so `tests/store/state-cli.test.js:332` (installed-tree test) failed with `Cannot find module 'better-sqlite3'`. Fixed by `npm ci` in the worktree (no code change). The test then passed and the full suite went green.
- [Rule 2 - Missing] Existing tests that relied on a bare `roadmap next` side effect (fix-round-6 R4-1/R4-3, dispatcher-dry-run drive loop) were given `--start`. No assertion was loosened.

## Not touched

state-store.js, migrateState/withStore, decisions.js id allocation, dispatch-lease.js. The pre-existing `.planning/state/kv.jsonl` and `run_events.jsonl` dirty files were left uncommitted.

## Self-Check: PASSED
