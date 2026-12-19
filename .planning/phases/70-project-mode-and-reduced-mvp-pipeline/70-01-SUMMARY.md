---
phase: 70-project-mode-and-reduced-mvp-pipeline
plan: 01
requirements-completed: [MILE-57, MILE-62, MILE-63]
ui_qa_ran: false  # CLI and workflow text, no rendered files
---

# 70-01 Summary: project.mode resolution, MVP init fields, budget, plan checks, one review pass

`project.mode: mvp` (exact value) selects the reduced pipeline fields in `init plan-phase` and `init execute-phase`, the 45/75 minute MVP budget, the D-c9573e plan checks and a one-pass final review for risk phases. Absent, `standard` and any unknown value resolve to standard (unknown adds `project_mode_notice`).

## Commits

- `4bdf984b` feat(70-01): resolve project.mode and MVP budget defaults (rigour.js, phase-budget.js, project-profile.js, project-mode.test.js, package.json)
- `2f5ff358` feat(70-01): project_mode in init, MVP budget wiring (gsd-tools.js)
- `25b21746` feat(70-01): MVP plan checks and one review pass (form-check.js, gsd-tools.js)
- `660e065c` test(70-01): byte-identity capture of standard init output

## Evidence

- Red and green runs: `.planning/phases/70-project-mode-and-reduced-mvp-pipeline/captures/70-01-task{1,2,3}-{red,green}.txt`
- Standard init byte-identity: `captures/70-01-standard-init-diff.txt`. Base `6a17e4aa` vs HEAD on a fresh fixture per run: the only added line per init is `"project_mode": "standard"`. `phase_base` differs only because each fixture commit has its own SHA.
- Affected suites green at HEAD (43 tests): project-mode, form-check, phase-budget, plan-sizer-notice. Also green: fix-round-7, fix-round-8, fix-round-14, review-gate (74 tests in the earlier run).
- Line budget: rigour.js 184, phase-budget.js 70, form-check.js 79 lines. gsd-tools.js net +19 lines.

## Test Delta

- added: 21 (`get-shit-done/bin/project-mode.test.js`, ADD, new file: no existing test owns project mode)
- updated: 0
- merged: 0
- deleted: 0
- net_test_loc: 274

## Deviations and notes

- Plan row "scope_exit turns the phase to standard ... budget 90" is satisfied on a non-risk phase (`Risk domains: none`). On a risk phase the standard budget with add-ons is 150, so the row was read as applying to a non-risk phase.
- The row "standard output keys = mvp keys minus mvp_pipeline" was already green before the code change (vacuous). It is a guard that only bites after the change.
- Conflict between plan text: Task 1 says a plan that fails to parse is not a scope exit (the phase stays mvp); the handler rule says unreadable reads standard. Implemented the Task 1 wording; a plan that cannot be read or parsed does not turn the phase to standard. Needs an owner ruling if fail-closed is preferred.
- `timeout` is not available on macOS; the byte-identity run used no timeout.
- Not run here: the phase-level pre-PR gate and full suite (phase end, coordinator). STATE.md and ROADMAP.md were not updated.

## Self-Check: PASSED
