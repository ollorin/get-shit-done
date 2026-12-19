---
phase: 70-project-mode-and-reduced-mvp-pipeline
verified: 2026-12-19T02:30:00Z
status: passed
ui_qa_ran: false  # no UI files: CLI tool and workflow prose only
open_critical_high: 0
passes: 1
---

# Phase 70: Project mode and reduced MVP pipeline Verification Report

**Phase Goal:** A project whose config says `project.mode: mvp` runs every phase on the reduced pipeline with the fixed risk-flow safety policy, while a project without the key behaves exactly as today apart from one new init field.
**Status:** passed (after three review findings fixed in 5651ff92 and 11fcaa15)
**Re-verification:** No

## Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Mode question at new-project/init-project, auto mode from idea doc; resolution standard/mvp/absent/unknown with notice; project_mode on every init carrying rigour; first line names mode; top-level `mode` untouched (A-w5elep, D-i1467g) | VERIFIED | rigour.js resolveProjectMode (exact `mvp` only; unknown -> standard + notice naming value); gsd-tools.js:11001 and :11125 add projectModeInitFields to the only two inits spreading resolveRigour; config-set guard gsd-tools.js:1309 (probe: `mvpx` rc=1, `mvp` rc=0); new-project.md 4.5 question + auto rule; init-project.md:29; first line in rigour.md, plan-phase.md, execute-phase.md; standard init diff capture captures/70-01-standard-init-diff.txt shows only `project_mode` added |
| 2 | MVP reduced steps, 45/75 budget overridable, never-skipped list holds, workflows branch on init field only | VERIFIED | MVP_PIPELINE rigour.js; phase-budget.js MVP_DEFAULTS/defaultsFor wired in limits/budgetFields/status and sizerNotices; execute-phase.md skip lines for ux sweep, docs, steward, demo name `project_mode`; plan-phase MVP branch (one research, one plan-check round); coordinator skips discuss; review gate one pass for MVP risk (gsd-tools.js:6700); phase complete refusal tested |
| 3 | D-c9573e risk policy: threat-model section, integration test per risk flow, top-model security review, no mutants/second pass; scope exit flagged and run standard | VERIFIED | form-check.js mvpPlanErrors (threat_model_section_missing, scope_exit_unflagged); plan-checker Dimension 13 MVP clause; verifier HIGH finding for missing integration test; risk_policy now reaches the verifier prompt (70-R02 fix); scope_exit plan -> standard, now fail-closed on unparseable plans (70-R01 fix); misspelled mode and scope_exit still need pass 2 (test) |
| 4 | Integration tests for the listed cases | VERIFIED | get-shit-done/bin/project-mode.test.js, 37 tests, wired in package.json `test`; full suite captures/70-02-full-suite.txt 3568 pass 0 fail; after fixes affected files captures/70-verify-fix-tests.txt 106 pass 0 fail |

## Requirements Coverage

| Requirement | Status | Blocking Issue |
|-------------|--------|----------------|
| MILE-57 (project mode key and question) | SATISFIED | none |
| MILE-62 (reduced pipeline and budget) | SATISFIED | none |
| MILE-63 (MVP risk-flow policy) | SATISFIED | none |

## Gates and tests

- No `stack.gates` profile key in this repo (`profile get stack.gates`: not set); `verify phase-gate 70 --pre-verifier` passed. Test evidence is the full-suite capture (newer than every code commit before the review; the later README commit is docs) plus the affected-file rerun after the review fixes.
- UI QA: not required (no UI files; phase-gate `ui_qa` not required).

## Review

One final pass (standard rigour, no risk add-ons): 70-REVIEW.md, three findings (2 MED, 1 LOW), all fixed and closed; open_critical_high 0.

Executor deviation (70-01 SUMMARY): unparseable plan not treated as scope exit. Judged a defect under the fail-closed rule and fixed (70-R01).

## Anti-Patterns Found

None blocking. Text-level tests cover workflow prose behaviour (LLM-executed); acceptable for this framework, code paths have behavioural tests.

## Gaps Summary

None.

_Verified: 2026-12-19T02:30:00Z_
_Verifier: Claude (gsd-verifier)_
