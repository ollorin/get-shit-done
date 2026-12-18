---
phase: 64-port-remaining-state-writers
review: final
format: v2
status: passed
passes: 1
open_critical_high: 0
verified: 2026-12-17T20:00:00Z
verified_commit: 0cea93f6
---

# Phase 64 final review (rule 10, merged with verification)

Scope: `git diff aa249ed0..0cea93f6 -- . ':!.planning'` against ROADMAP Phase 64 criteria 1-7, the hard constraints, the 64 plans, 64-THREAT-MODEL.md, 64-COMMAND-REVIEW.md and PRD `sqlite-project-state` (A-01..A-07).
Probe evidence: `captures/64-review-probe.txt` (scripts `captures/64-review-probe.js`, `captures/64-review-probe-decisions.js`; temp git repos outside the worktree; exit code = failed assertions).

Probe results: new-project-style `state migrate` creates the store in the git common dir; `phase complete` refuses without a verdict row and passes with one; `phase complete` and `milestone complete` edits survive `state render` and a later `state update` byte for byte; a lost store rebuilt by `state migrate` from the rendered STATE.md/ROADMAP.md reproduces both views byte for byte; `adoptState` (the `project upgrade` step) migrates a pre-store project, is a no-op on rerun, refuses an unparseable STATE.md without touching it; `project-upgrade.test.js` covers the per-project refusal (36/36 targeted pass). One failure: section 6 (64-R01).

| id | sev | state | owner | what | fix |
|---|---|---|---|---|---|
| 64-R01 | HIGH | closed 9a7dd1f4 | 64 | Decision ledger is not recoverable (PRD A-04, storage risk domain "lossless"). Since 64-03 `decisions.js` writes rows only to the store (decisions.js:249-253 writes DECISIONS.md, nothing else); `migrateState` imports only `.planning/DECISIONS.jsonl` (gsd-tools.js:2992), never the committed DECISIONS.md view. A lost store or a fresh clone (store lives in `.git`, A-01; `migrateOnInit` gsd-tools.js:10911 auto-migrates) drops every decision recorded after cut-over, and the next `decisions` write re-renders DECISIONS.md without them, so the loss is committed. Probe: D-01 added, store deleted, `state migrate` -> `decisions: 0`, `decisions list` -> `[]` (captures/64-review-probe.txt section 6). | Make the importer's source a committed view: `writeView` also writes `.planning/DECISIONS.jsonl` (one full record per line, same tx) so the existing `parseLedger` import recovers it; no new parser. Add a decisions.test.js case: add, delete the db, migrate, list returns the row; mutant = drop the JSONL write. |
| 64-R02 | LOW | closed 9a7dd1f4 | 64 | Store-only run rows (waivers `waivers:<phase>`, phase/plan checkpoints, leases, run_events) are not in any committed view; after a lost store or fresh clone a waived step fails again and `phase complete` refuses until `phase checkpoint` is re-recorded. Fails closed, so no unsafe outcome. PRD A-04 does not say which rows a rebuild loses. | State in the PRD/A-04 note and `references/resilience.md` that run rows are not rebuilt and fail closed (re-run `deferred add` / `phase checkpoint`). No code. |
| 64-R03 | LOW | closed 9a7dd1f4 | 64 | `run-selected-specs.mjs:37-39` parses the rendered DECISIONS.md positionally (`[id, , , answer, source, status]`); its only test (preset-affected.test.js:480) uses a hand-typed table, so a column change in `decisions.render` (decisions.js:224-225) breaks the reader with no red test (it fails closed: scope refused). | Build the test fixture from `decisions.js` `render()` output instead of a literal table (parity pin). |
| 64-R04 | LOW | closed 9a7dd1f4 | 64 | `agents/gsd-plan-checker.md:513` says CHECKPOINT.json/TASK-CHECKPOINT.json are "written by `gsd-tools phase checkpoint`"; false since 64-03 (kv rows, gsd-tools.js:9395). The exemption itself is still needed for legacy phase directories. | Reword to "legacy run-state files (`CHECKPOINT.json`, `TASK-CHECKPOINT.json`, from before the store)"; the pin in tests/fix-round-5.test.js:71 (`[^)]*`) still matches. |
| 64-R05 | LOW | closed 9a7dd1f4 | 64 | `renderViews` gsd-tools.js:3108 re-queries `view:ROADMAP.md` into a local `roadmapTemplate` that shadows the helper at gsd-tools.js:1775 (second copy of the read). | Use `const template = roadmapTemplate(db)`. |
| 64-R06 | LOW | closed 9a7dd1f4 | 64 | `project upgrade`: `adoptState` runs before the write step (project-upgrade.js:148); if sync/write then fails, the store is migrated but the rendered views stay uncommitted, and a rerun gets `rendered: []` (gsd-tools.js:3133) so the upgrade commit never carries them. The planning dirty check (project-upgrade.js:142) does not cover STATE.md/ROADMAP.md, so uncommitted hand edits in them are committed by the adopt. | Add the three view paths to the planning dirty check, and on apply include a view path in the commit when `git status` shows it changed (not only when adopt rendered it this run). |
| 64-R07 | LOW | closed 9a7dd1f4 | 64 | `verify append-gap` (gsd-tools.js:5097-5160) has no workflow caller (only a table row in verifier-detail.md:505) and writes a VERIFICATION `status` no gate reads. | Delete the command, its tests and the verifier-detail sentence (net lines down), or keep it as an eval-candidate feeder; see ruling (a). |

## Rulings on the coordinator's open items

- (a) `verify append-gap` writing `status: gaps_found`: acceptable. Its only reader is `buildEvalCandidatesFromVerificationFile` (gsd-tools.js:5046, regression-fixture builder), plus the legacy import `legacyOutcomeRows` (gsd-tools.js:2945); neither gates a phase. Criterion 6 ("no status field that anything reads" for gating) holds. The command is dead weight (64-R07, LOW).
- (b) `gsd-plan-checker.md:513`: keep the exemption (legacy phase directories still hold those files); the "written by" clause is wrong (64-R04, LOW).
- (c) `run-selected-specs.mjs` reading DECISIONS.md: accepted; deployed preset scripts cannot load the fork's store and the parse fails closed. Needs a render parity test (64-R03, LOW). Note it becomes moot-proof if 64-R01 restores DECISIONS.jsonl as a view: the script could then read the JSONL again.
- (d) exit 1 `NOT_A_GIT_REPO` outside a git repo (state-store.js:97, probe section 5): accepted. A-01 puts the store in the git common dir; every GSD project is a repo; refusing is fail-closed.
- (e) LSP "Unreachable code" at gsd-tools.js ~4829-4895, 5146-5177, 5401-5444: `return;` after `process.exit()` (typed `never`). Blame: commits fa08bc913, 2280381e2, 8c6eb5e2a (July), 0 `process.exit` lines added by this phase: not port leftovers, not dead code; leave them (they guard tests that stub `process.exit`). `roadmapTemplate`/`setRoadmapTemplate` (gsd-tools.js:1775-1776) are live: 5 and 5 callers (8596-9531); the "unused" report is the shadowing local at :3108 (64-R05).

## Criteria

| # | verdict | evidence |
|---|---|---|
| 1 | met except recoverability of decisions | `withStateWrite` gsd-tools.js:1757-1771 (fn + event + render in one `store.tx`); `migrateOnInit` :10911, `adoptState` :3129, new-project.md:1086; probe sections 1-4. 64-R01 |
| 2 | met | 64-COMMAND-REVIEW.md |
| 3 | met | tests/reference-sweep.test.js hand-edit predicate |
| 4 | met | decisions.js amend; ALIAS_STATUS removed (64-02) |
| 5 | met | token-usage-ledger.js, savings-report.js, dashboard-server.js deleted |
| 6 | met | `readPhaseVerification` :6620 reads the verdict row; probe: `phase complete` refuses without it |
| 7 | met | `git diff --shortstat main HEAD -- get-shit-done/bin ':!get-shit-done/bin/*.test.js'`: +1613 -2535 (net -922); full suite 3409/3409 (`.tmp/64-04-fix.log`), targeted 36/36 at HEAD |

Owner rules: no classes, DAO or error hierarchies added; helpers checked have 2+ callers; net lines down. Form note (not a finding): no `captures/gates.txt` for the phase.

## Re-check (rule 12, commit 9a7dd1f4)

All seven rows closed. R01: `decisions.js:253` writes DECISIONS.jsonl with the view; `captures/64-recheck-probe.txt` (probe copy asserting the JSONL exists): add, delete store, migrate, `decisions list` returns D-01, exit 0. The new test (decisions.test.js "decisions survive a lost store") goes red with that line removed (scratch copy `.tmp/r12mut`). R02: PRD A-04 and resilience.md "Lost store" state the rebuild limits. R03: preset-affected.test.js:480 builds its table from `render()`. R04: plan-checker.md:513 reworded. R05: gsd-tools.js:3108 uses `roadmapTemplate(db)`. R06: project-upgrade.js `VIEWS` in the dirty check and the commit paths, test added (project-upgrade.test.js). R07: `git grep -n "append-gap\|appendVerificationGap"` outside `.planning` returns nothing. Targeted tests: decisions, project-upgrade, preset-affected 161/161 pass.
