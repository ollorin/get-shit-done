---
phase: 70-project-mode-and-reduced-mvp-pipeline
plan: 02
requirements-completed: [MILE-57, MILE-62, MILE-63]
ui_qa_ran: false  # workflow and agent text only, no rendered files
---

# 70-02 Summary: MVP prose, execute and verifier branches, mode question at init

The prose half of `project.mode: mvp`: one MVP section in `references/rigour.md`, the mode-bearing first line, branches keyed on the 70-01 init fields (`project_mode`, `mvp_pipeline`), the D-c9573e checks in plan-checker and verifier, and the Normal / MVP question at `new-project` and `init-project`. No new command, no forked workflow.

## Commits

- `338e7f02` docs(70-02): MVP section and plan-side branches (rigour.md, plan-phase.md, gsd-plan-checker.md, gsd-phase-coordinator.md, project-mode.test.js)
- `82a3583d` docs(70-02): MVP execute branches and verifier brief (execute-phase.md, gsd-verifier.md, project-mode.test.js)
- `5a054cc8` docs(70-02): Normal / MVP question at init (new-project.md, init-project.md, project-mode.test.js)
- `c1d55d0c` fix(70-02): MVP prose inside the agnostic lint and the init field contract (rigour.md, plan-phase.md, execute-phase.md, gsd-verifier.md)

## Evidence

- Task 1 and Task 2 rows red before the prose: `captures/70-02-task1-red.txt` (6 fail), `captures/70-02-task2-red.txt` (4 fail). Green after: `captures/70-02-task1-green.txt` (28 pass), `captures/70-02-task2-green.txt` (45 pass), `captures/70-02-task3-green.txt` (35 pass).
- Full suite on the fixed tree: `captures/70-02-full-suite.txt` (3568 tests, 3568 pass, 0 fail). The first full run, before `c1d55d0c`, failed 4: `captures/70-02-full-suite-first-run-red.txt`.
- Verifier preamble: 6165 estimated tokens against the 7000 budget in `get-shit-done/config/prompt-budgets.json`.
- Mode reads: `git grep -n "project.mode" -- get-shit-done/workflows` shows only the 4.5 question (`new-project.md`) and the 2a pointer that names it. No workflow reads config for the mode; every branch keys on `project_mode` or `mvp_pipeline`.
- `gsd-planner.md` is not edited (preamble at its token limit); the planner gets the MVP rules through the step 8 prompt in `plan-phase.md`.

## Test Delta

- added: 14 (`get-shit-done/bin/project-mode.test.js`, ADD: the file is 70-01's, the 14 cases are new wiring rows over shipped text and the init output)
- updated: 0
- merged: 0
- deleted: 0
- net_test_loc: 124

## Deviations and notes

- **[Rule 1 - Bug] "payments" replaced by "value-moving flows"** in `rigour.md` and `gsd-verifier.md`. The agnostic lint (`scripts/agnostic-lint/terms.json`, class `money`) forbids "payment" in core GSD prose; the first full run failed on it.
- **[Rule 1 - Bug] `mvp_pipeline` removed from the workflow Parse JSON lists.** It is emitted only in MVP, and `tests/fix-round-13.test.js` requires every field named on those lines to exist in the standard init output. `rigour.md` now says it is MVP-only.
- **Task 3 rows were written after the Task 3 prose edit**, so no red capture exists for them. Their green run is `captures/70-02-task3-green.txt`.
- The plan's Task 4 "one full run" became two: the first full run found the 4 failures above, the second is the green run cited here. Both are in captures.
- `STATE.md` and `ROADMAP.md` were not updated; the phase coordinator owns them, as in 70-01.
- Not run here: the phase-end pre-PR gate (`scripts/pre-pr-gate.sh`), which the phase coordinator runs once on the final tree.

## Self-Check: PASSED
