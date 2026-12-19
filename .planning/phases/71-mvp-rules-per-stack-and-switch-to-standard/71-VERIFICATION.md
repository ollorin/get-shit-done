---
phase: 71-mvp-rules-per-stack-and-switch-to-standard
verified: 2026-12-19T00:00:00Z
status: passed
ui_qa_ran: false  # no rendered files (CLI, preset rule text and workflow prose only)
open_critical_high: 0
passes: 1
---

# Phase 71: MVP rules per stack and switch to standard Verification Report

**Phase Goal:** An MVP project gets our rules for its stack plus the MVP overlay, and editing `project.mode` to `standard` moves it to the full flow at the next phase start with no other step.
**Verified:** 2026-12-19
**Status:** passed (0 CRITICAL/HIGH; 2 MEDIUM, 4 LOW findings listed below for the fix dispatch)
**Re-verification:** No (initial)
**Diff reviewed:** `git diff 426333e6..46a763cc -- get-shit-done agents README.md package.json`

## Goal Achievement

### Observable Truths (ROADMAP phase 71 SC1-SC4, MILE-61, MILE-65)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | MVP deploy = base preset with its capability-gated rules; Flutter/Supabase packs through the existing pack mechanism; Cloudflare base alone; igaming never offered | VERIFIED | `MVP_PRESETS = ['base']` project-deploy-render.js:245; `availablePresets(root, mode)` filter project-context.js:128; `init new-project` passes the mode gsd-tools.js:11294; `planDeploy` refuses a non-MVP preset in mvp project-deploy.js:220-222 (covers init, sync and upgrade, which call `planDeploy`, project-upgrade.js:124); packs `presets/packs/{flutter,supabase}/preset.json` install via `pack install`; MVP pack step new-project.md:553. Tests: project-mvp-rules.test.js "MVP offers only base", "an MVP deploy plus the selected packs ..." over 4 stacks (Cloudflare: no pack). Pack text is generic (terms test + agnostic lint ok). |
| 2 | One overlay rule deployed only when `project.mode` is exactly `mvp`, removed by the next sync otherwise; allows hard-coding/local storage of non-critical data, states D-c9573e scope rules and minimal tests, never overrides a security rule; CLAUDE.md names the mode in one line | VERIFIED | `mode` file key project-deploy-render.js:165,182; filter `f.mode === null \|\| f.mode === mode` :211-212; fail-closed `projectModeOf` :246; preset entry base/preset.json:419-426; overlay text base/rules/mvp-overlay.md:7-25 (D-d35hge line 8, scope rules 12-17, tests 21-22, security precedence 25); CLAUDE.md line base/CLAUDE.md:85. Sync deletes the unedited overlay and changes only the mode line, config and manifest (test "switching to standard and syncing ..."); an edited overlay is kept as orphan. |
| 3 | Edit to `standard` takes effect at the next phase start; running phase keeps its mode; completed MVP phases not reopened; first standard phase's plan lists MVP-only-tested critical flows; no switch command | VERIFIED (roadmap-run path; see F1 for standalone runs) | Pin on each non-resumed `phase_start` gsd-tools.js:12150-12153; `pinnedMode` rigour.js:172-175 (latest pin wins); `projectModeFor` reads the pin gsd-tools.js:10767-10769; `mvpCarryover` rigour.js:179-191 -> init `mvp_carryover` gsd-tools.js:11126,11137; `carryover_section_missing` form-check.js:65-67; planner/checker prompts plan-phase.md:345,457; checker dimension gsd-plan-checker.md:557. Nothing reopens a completed phase (no code path writes to completed phases). No new command (`git grep -n -i -e "mode switch" -e "switch-mode" -e "'switch'" -- get-shit-done/bin` hits only a keyword list in test-worklist.js:32). |
| 4 | Integration tests: deploy per known stack; sync after switch removes overlay and nothing else; igaming never offered for MVP; switch between two phases; switch during a running phase | VERIFIED | project-mvp-rules.test.js and project-mode-switch.test.js (rows: two phases, running phase incl. scope_exit, resumed start keeps pin, parked restart re-pins, no-store reads live and creates no store, carryover first-standard-only). Mutant captures 71-01-M1..M9 show reds. |

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| get-shit-done/bin/rigour.js (`pinnedMode`, `mvpCarryover`, `resolveProjectMode(.., pinned)`) | VERIFIED | exists, pure, wired from gsd-tools.js |
| get-shit-done/bin/gsd-tools.js (pin write, `phaseStarts`, init field, verify form) | VERIFIED | wired |
| get-shit-done/bin/form-check.js (carryover heading) | VERIFIED (see F2) | wired via `cmdVerifyForm` |
| get-shit-done/bin/project-deploy-render.js / project-deploy.js / project-context.js | VERIFIED | mode filter, MVP refusal, offer filter |
| presets/base/rules/mvp-overlay.md, presets/base/preset.json, presets/base/CLAUDE.md | VERIFIED | deployed by `project init` in mvp |
| presets/packs/flutter, presets/packs/supabase | VERIFIED | installable, generic |
| project-mode-switch.test.js, project-mvp-rules.test.js | VERIFIED | in package.json `test` |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| `roadmap next --start` | run_events `phase_start.project_mode` | `pin()` gsd-tools.js:12152 | WIRED |
| init plan/execute-phase | pinned mode | `projectModeFor` -> `rigour.pinnedMode(phaseStarts())` | WIRED |
| init plan-phase | `mvp_carryover` | `rigour.mvpCarryover` gsd-tools.js:11126 | WIRED |
| plan-phase step 8/10 prompts | planner/checker | `**MVP carryover:**` lines | WIRED |
| config `project.mode` | overlay file | `renderPreset` mode filter | WIRED |
| init new-project | `available_presets` (base only) | `availablePresets(.., mode)` | WIRED |

### Requirements Coverage

| Requirement | Status | Blocking Issue |
|-------------|--------|----------------|
| MILE-61 | SATISFIED | none |
| MILE-65 | SATISFIED | none (F1 is a scope limit of the standalone path) |

### Test and Gate Evidence

- Affected tests run by the verifier on HEAD 46a763cc: `node --test` project-mode-switch, project-mvp-rules, project-mode, project-pack, project-context, project-deploy*.test.js, preset-base*.test.js: **862 tests, 862 pass, 0 fail** (captures/71-verify-tests.txt).
- `node scripts/agnostic-lint.js check`: `agnostic-lint: ok (39 denied, 392 allowed)` (captures/71-verify-agnostic-lint.txt).
- No `stack.gates` in config (`profile get stack.gates` -> key not set) and no captures/gates.txt; per the dispatch the verifier ran the affected set itself. `--no-check` guard: not applicable (Node CLI repo, no backend config).
- UI QA: no rendered files in the diff -> `ui_qa_ran: false`.

## Final Review Findings (rule 10/11)

No CRITICAL or HIGH.

- **F1 MEDIUM** gsd-tools.js:12150-12153, rigour.js:195-196, README.md:198 -- the mode pin is written only by `roadmap next --start`. A phase run standalone (`/gsd:plan-phase`, `/gsd:execute-phase` without execute-roadmap) has no pin and reads `project.mode` live, so an edit during that phase flips its mode mid-run (standard -> mvp would relax a running standard phase). README states "Editing it takes effect at the next phase start" unconditionally. Fix: pin on the first `init plan-phase`/`init execute-phase` of a phase with no pin (append a pinned start event), or narrow the README/rigour.md sentence to roadmap runs.
- **F2 MEDIUM** form-check.js:47,65-67 -- the carryover check looks only at unexecuted plans (`plans` excludes plans with a SUMMARY). In the first standard phase, gap-closure plans added after the plan that carried the section ran fail `carryover_section_missing`, forcing a duplicate section. Fix: test `CARRYOVER_HEADING` over every `-PLAN.md` of the phase (executed included).
- **F3 LOW** gsd-tools.js:10758-10764 -- `phaseStarts` swallows any store read fault and falls back to live config with no notice; a pinned mvp phase silently re-resolves from config. Fix: return the fault and print a stderr notice (code-style 1, "errors are values").
- **F4 LOW** rigour.js:190 -- `mvp_carryover` keys sorted lexicographically (`['10','2']`, probed). Fix: sort with the phase-number comparator.
- **F5 LOW** new-project.md:553, project-mvp-rules.test.js `selectPacks` -- pack selection exists only as workflow prose; the test re-implements the rule, so it proves the descriptions match the test's own reading, not the agent's. Acknowledged open risk; a `pack list --stack` helper would make it code.
- **F6 LOW** gsd-tools.js:11126-11137 -- `init plan-phase` opens the store and reads all events 3+ times per call (`projectModeFor` invoked repeatedly). Performance only; compute once.

Form note (not a gap): the SUMMARY claims were not used as evidence; all rows above trace to code and the verifier's own test run.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| gsd-tools.js | 10763 | silent catch returning [] | Info | F3 |

No logical-cohesion regression: changes stay in the owning modules.

### Human Verification Required

None.

### Gaps Summary

All four success criteria hold; no gaps. Two MEDIUM findings (F1 standalone-run pin, F2 gap-closure carryover check) go to the fix dispatch.

---

_Verified: 2026-12-19_
_Verifier: Claude (gsd-verifier)_
