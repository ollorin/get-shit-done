# 65-01 Summary

`roadmap next` returns every dependency-ready phase up to `parallel.max_phases` (default 2), started first, with `phases` and `free_slots`; `--exclude` is always honoured and each excluded phase counts against the cap. `phase-plan-index` returns `ready` and `max_plans`. `workflow.parallel_phases` and `parallel_opportunities: []` (init execute-roadmap) are deleted; the dead `parallelization` sub-keys are gone from the template. Runner, phase and planner prose updated.

Red-before-green: the new rows fail against the old code by construction (no `phases`, `free_slots`, `ready` fields); the old exclude/parallel_phases tests were rewritten, never skipped. Existing `next` unit tests now pass `max_phases: 1` because a default cap of 2 returns two phase_start logs.

Note: `git grep parallel_opportunities` still shows gsd-tools.js:8369, the live DAG command output (`detectParallelOpportunities`), a different feature; left in place.

Test results: `npm test` 3409 tests, 3409 pass, 0 fail, 0 skipped.

## Self-Check: PASSED
