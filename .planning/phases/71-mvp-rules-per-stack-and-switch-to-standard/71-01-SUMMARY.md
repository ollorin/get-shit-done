---
phase: 71-mvp-rules-per-stack-and-switch-to-standard
plan: 01
requirements-completed: [MILE-65]
ui_qa_ran: false  # CLI and workflow text, no rendered files
---

# 71-01 Summary: switch to standard takes effect at the next phase start

`roadmap next --start` pins `project_mode` on each new `phase_start` (`mvp` only for the exact config value, else `standard`); a resumed start is not pinned. A phase reads its pin, else config live. The first standard phase after an MVP phase gets init `mvp_carryover`, and `verify form` requires its plans to carry a `## Carried-over MVP coverage` section. No switch command was added (D-i1467g): the switch is editing `project.mode`.

## Commits

- `efb28cf8` feat(71-01): pin project mode on phase start (`rigour.pinnedMode`, `rigour.resolveProjectMode(..., pinned)`, `projectModeFor`, `phaseStarts`, the pin in `cmdRoadmapNext`)
- `d556cdc4` feat(71-01): MVP carryover init field and plan check (`rigour.mvpCarryover`, `form-check.checkPlans` `carryover` option, `cmdInitPlanPhase`, `cmdVerifyForm`)
- `72bb105c` docs(71-01): switch and carryover prose (`references/rigour.md` MVP section, `workflows/plan-phase.md` steps 8 and 10, `agents/gsd-plan-checker.md`)
- `41be5e10` test(71-01): cover the re-pin of a parked restart
- `2b66a21e` test(71-01): cover a checkpointed parked resume keeping its pin

## Test Delta

added: 1
updated: 0
merged: 0
deleted: 0
net_test_loc: 213   (git diff --shortstat 426333e6 -- '*.test.*')

| DISPOSITION | file | covered by |
|---|---|---|
| ADD | get-shit-done/bin/project-mode-switch.test.js | new file: no existing test owns the pin, carryover or form-check path of this change; listed in the `package.json` test script |

## Acceptance rows

All rows of Tasks 1-3 have a case in `project-mode-switch.test.js` (20 tests, all green):

- Task 1, switch between two phases: `a switch takes effect at the next phase start...`.
- Task 1, running phase: `a config edit made after a phase started...` (mvp_pipeline kept) and `scope_exit still forces standard...` (notice).
- Task 1, config before start: `a config edit made before a phase starts gives that phase standard`.
- Task 1, resumed start: `a resumed start is not pinned again...` and `a parked phase resumed from its checkpoint keeps its original pin`.
- Task 1, parked retry without checkpoint: `a parked phase restarted without a checkpoint re-pins the current mode`.
- Task 1, no store: `a project with no roadmap start reads config live and creates no store`.
- Task 1, unit: two `pinnedMode` tests.
- Task 2, carryover only on the first standard phase: `only the first standard phase after an MVP phase carries the MVP keys`.
- Task 2, pure standard unchanged: `a project that never ran MVP has no mvp_carryover key...`.
- Task 2, scope exit and unit: two `mvpCarryover` tests (null for an mvp-resolved phase, an own-pin mvp phase, an empty set).
- Task 2, form check: `form check fails a carryover phase...` and `a phase that is not a carryover needs no section`.
- Task 3, prose: four shipped-text tests (rigour.md bullet, step 8 and step 10 prompts, parse line excluded, checker dimension); `node scripts/agnostic-lint.js check` exit 0.

## Mutants (throwaway worktree at HEAD, removed after each run)

Each mutant changes one line; the test file was run against it. Captures: `captures/71-01-M{1..9}-mutant.txt`.

- M1 pin write dropped (`gsd-tools` `pin`): 7 fail
- M2 `pinnedMode` first-wins: 1 fail
- M3 `resolveProjectMode` ignores the pin: 3 fail
- M4 carryover standard-between check removed: 2 fail
- M5 form check disabled: 1 fail
- M6 store existence check removed: 1 fail
- M7 `mvp_carryover` not emitted: 1 fail
- M8 `!e.resumed` removed (resumed starts pinned): 1 fail
- M9 `mvpCarryover` own-pin mvp check removed: 1 fail

## Captures

- Task 1: `captures/71-01-task1-red.txt` (first run before the implementation; several failures there are fixture errors (`phaseDir` path, `pinnedMode is not a function`), not only the asserted behaviour), `captures/71-01-task1-green.txt`, `captures/71-01-task1-parked-green.txt`, `captures/71-01-task1-resumed-green.txt`
- Task 2: `captures/71-01-task2-red.txt`, `captures/71-01-task2-green.txt`
- Task 3: `captures/71-01-task3-red.txt`, `captures/71-01-task3-green.txt`
- Neighbour suites: 189 tests (Task 1 set), 70 tests (Task 2 set), 112 tests (Task 3 set), all green. `verify form 71` passed.

## Deviations

- [Rule 3 - Blocking] `cmdVerifyForm` ignores the `--plans-only` flag named in the plan's verify line; the tests call `verify form <phase>`.
- Task 3: the checker prompt in `plan-phase.md` step 10 has no `Project mode` line; the `MVP carryover` line sits after the `Phase requirement IDs` line instead.
- Task 1: the parked-restart rows were added after the first green run. Their first runs failed on fixture mistakes (missing `--retry-parked`, missing phase directory for the checkpoint); fixed, then passed. A probe confirmed that a parked phase restarts only with `--retry-parked`.

## Self-Check: PASSED
