---
format: v2
passes: 1
open_critical_high: 0
---
# Phase 70 final review (pass 1)

Diff: `git diff 0793d883^..HEAD -- . ':!.planning'`. Code paths reviewed: rigour.js (resolveProjectMode, scopeExitPlan, projectModeFields), phase-budget.js (MVP_DEFAULTS, defaultsFor), form-check.js (mvpPlanErrors), gsd-tools.js (config-set guard, init plan/execute-phase fields, review-gate risk flag, verify form, budget status, sizer notice), project-profile.js, workflows/agents/commands prose.

| id | sev | state | owner | fix |
|----|-----|-------|-------|-----|
| 70-R01 | MED | closed | verifier | 5651ff92 |
| 70-R02 | MED | closed | verifier | 5651ff92 |
| 70-R03 | LOW | closed | verifier | 11fcaa15 |

- 70-R01 MED get-shit-done/bin/rigour.js:159 scopeExitPlan treated an unreadable or unparseable plan as "not a scope exit", so the phase stayed on the reduced pipeline; the scope-exit check is a risk gate and must fail closed (handler rule "Gates fail closed"). Fix: unreadable or unparseable plan resolves standard with a notice naming the plan and reason; test `a plan whose frontmatter cannot be parsed fails closed...` in get-shit-done/bin/project-mode.test.js, red on the old catch (verified by a temporary mutant), green after.
- 70-R02 MED get-shit-done/workflows/execute-phase.md:49 keyed the MVP security brief on `mvp_pipeline.risk_policy`, a path init never emits (rigour.js:181 puts `risk_policy` top-level), and the verifier prompt template (verify_phase_goal) passed no `risk_policy`, so agents/gsd-verifier.md:21-23 (keyed on "dispatch `risk_policy`") could never engage. Fix: line 49 names init `risk_policy`; the verifier prompt carries a `risk_policy:` line; text test added, red on the old prose.
- 70-R03 LOW commands/gsd/init-project.md:29 and get-shit-done/workflows/new-project.md:338 said `config get project.mode --default none` "prints `none`"; without `--raw` it prints JSON. Fix: `--raw` added (probe prints `none`).

Judged and not a finding: form-check scans only `<action>` blocks for scope-exit terms (plan decision); planner.md keeps its T0 line while the MVP planner prompt points at rigour.md MVP section, and the plan-checker carries the override (gsd-plan-checker.md Check 8-T4 #3); no gate in bin/ requires `{N}-THREAT-MODEL.md` (git grep -n "THREAT-MODEL" -- get-shit-done/bin/*.js: no non-test hit), so MVP risk phases are not refused for lacking it.

Sweeps: `git grep -n -e risk_policy -e mvp_pipeline -- . ':!.planning'`; `git grep -n "config get project.mode" -- . ':!.planning'`; `git grep -n resolveRigour -- get-shit-done/bin` (only init plan-phase and execute-phase spread rigour; both carry project_mode).

Code-style checklist: rigour.js additions return values (no throws crossing modules), no input mutation, the scope-exit reason is a small expression; cohesion of rigour.js holds (mode resolution sits beside rigour resolution as the ROADMAP criterion asks).
