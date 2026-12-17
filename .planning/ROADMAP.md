# Roadmap: GSD Enhancements

## Milestones

- ✅ **v1.9.0 GSD Enhancements** — Phases 1-14 (shipped 2026-02-19)
- ✅ **v1.9.1 Upstream Sync** — Phases 18-20 (completed 2026-02-19)
- ✅ **v1.10.0 Autonomous Phase Discussion** — Phases 21-25, 33 (shipped 2026-02-21)
- ✅ **v1.11.0 System Hardening** — Phases 26-30 (completed 2026-02-20)
- ✅ **v1.12.0 Autonomous Quality & Flow** — Phases 34-40 (completed 2026-03-11)
- 🚧 **v1.13.0 Product Discovery & Docs Automation** — Phases 41-43 (unreconciled; scope present in codebase)
- ✅ **v1.14.0 Enforcement & Integration** — Phases 44-53 (shipped 2026-07-06, PR #3)
- ✅ **v1.15.0 Self-Improving Quality Loop** — Phases 54-61 (shipped 2026-07-06)
- 🚧 **v1.16.0 SQLite Project State** — Phases 63-65 (in progress)

Full details for shipped milestones archived under `.planning/milestones/`.

## Phases

<details>
<summary>✅ v1.9.0 GSD Enhancements (Phases 1-14) — SHIPPED 2026-02-19</summary>

- [x] Phase 1: Auto Mode Foundation (9/9 plans)
- [x] Phase 2: Auto Mode Refinement (6/6 plans)
- [x] Phase 3: Knowledge System Foundation (5/5 plans)
- [x] Phase 4: Knowledge Extraction & Hooks (6/6 plans)
- [x] Phase 5: Knowledge Permissions & Safety (6/6 plans)
- [x] Phase 6: Autonomous Execution Core (6/6 plans)
- [x] Phase 7: Autonomous Execution Optimization (6/6 plans)
- [x] Phase 8: Notifications & Observability (8/8 plans)
- [x] Phase 8.1: Telegram MCP Server (6/6 plans)
- [x] Phase 9: Doc Compression Hooks (5/5 plans)
- [x] Phase 10: GSD Installation System (4/4 plans)
- [x] Phase 10.1: Multi-Instance MCP Safety (4/4 plans)
- [x] Phase 11: Session-End Knowledge Extraction (4/4 plans)
- [x] Phase 12: Historical Conversation Mining (3/3 plans)
- [x] Phase 13: Cross-Phase Integration Fixes (1/1 plans)
- [x] Phase 14: Telegram MCP Audit & Rework (6/6 plans)

Full details: `.planning/milestones/v1.9.0-ROADMAP.md`

</details>

<details>
<summary>✅ v1.10.0 Autonomous Phase Discussion (Phases 21-25, 33) — SHIPPED 2026-02-21</summary>

- [x] Phase 21: Knowledge Global Migration (3/3 plans)
- [x] Phase 22: Discuss Step & Meta-Answerer (4/4 plans)
- [x] Phase 23: Telegram Escalation (2/2 plans)
- [x] Phase 24: Telegram Notifications (4/4 plans)
- [x] Phase 25: End-to-End Validation (4/4 plans)
- [x] Phase 33: v1.10.0 Tech Debt Closure (2/2 plans)

Full details: `.planning/milestones/v1.10.0-ROADMAP.md`

</details>

<details>
<summary>✅ v1.14.0 Enforcement & Integration (Phases 44-53) — SHIPPED 2026-07-06</summary>

- [x] Phase 44: Reliability Foundations & Dead-Code Cleanup (5/5 plans)
- [x] Phase 45: Deterministic Phase-Gate & Deferral Protocol (5/5 plans)
- [x] Phase 46: Artifact-Generation & Coverage Gates (4/4 plans)
- [x] Phase 47: Telegram Escalation Reliability (3/3 plans)
- [x] Phase 48: Satellite Injections: Mining, Discovery, Debugger (4/4 plans)
- [x] Phase 49: Knowledge Auto-Wiring & CLI Cleanup (4/4 plans)
- [x] Phase 50: Final Deletions, Hook Fixes & Verification Sweep (2/2 plans)
- [x] Phase 51: Run Resilience — Auto-Resume & State Sanity (3/3 plans)
- [x] Phase 52: Skew Detection, Telemetry & Model Registry (4/4 plans)
- [x] Phase 53: Eval Harness, Prompt Hygiene & Injection Hardening (3/3 plans)

Full details: `.planning/milestones/v1.14.0-ROADMAP.md`

</details>

<details>
<summary>✅ v1.15.0 Self-Improving Quality Loop (Phases 54-61) — SHIPPED 2026-07-06</summary>

- [x] Phase 54: Structured Handoffs & Invariant Re-Injection (4/4 plans)
- [x] Phase 55: Failures-to-Regression Pipeline (3/3 plans)
- [x] Phase 56: Reflective Prompt Optimization (3/3 plans)
- [x] Phase 57: Outcome-Informed Routing Ledger & Bounded Escalation (4/4 plans)
- [x] Phase 58: Honest Token Accounting (3/3 plans)
- [x] Phase 59: Dormant Quality Agents Wired In (4/4 plans)
- [x] Phase 60: Adversarial Plan Review (3/3 plans)
- [x] Phase 61: Project-Aware Pre-PR Gate (3/3 plans)
- [ ] Phase 66: Store backup in git

Full details: `.planning/milestones/v1.15.0-ROADMAP.md`

</details>

### 🚧 v1.16.0 SQLite Project State (In Progress)

**Milestone Goal:** Move GSD project state into one SQLite store shared by all worktrees, port or delete the markdown-patching gsd-tools commands, make parallel phases/plans a reliably dispatched default with balance, and add a worktree reaper. Design: simple, elegant, no over-engineering; code deleted counts as progress.

**Rescoped 2026-12-17 (owner):** the free-model run was stopped after Phase 62 and two plans of 63. Remaining work is 3 phases. Process is light: one planner pass, one executor per plan, one verifier per phase; no risk-domain paperwork.

**Hard constraints for every plan:**
- The store is the single file `get-shit-done/bin/state-store.js`; a store helper exists only when two or more commands call it.
- The command surface stays `gsd-tools`; no second CLI, no DAO layer, no classes, no error hierarchies.
- A ported command keeps its CLI arguments and its JSON output shape (workflows parse it); its markdown-patching code is deleted in the same commit.
- Tests of removed markdown behaviour are deleted or rewritten against the store, never skipped; every plan ends with the full `npm test` green.

**Baseline from the stopped free-model run (not a phase):** store core `lib/store/index.js`, `lib/store/schema.sql`, `tests/store/store.test.js` (WAL, busy timeout, immediate transactions, allow-listed statuses, db in the git common dir) and the unreviewed ports in commits d05abe11, 63dc3b30, de49ceed. Phase 63 reviews and reworks them.

#### Phase 63: Store-backed state with migrate and render
**Goal:** A project can be converted with `gsd-tools state migrate`, and every `gsd-tools state *` command reads and writes the store with its previous output contract, re-rendering STATE.md as a generated view after each write.
**Depends on:** Nothing (first phase of the rescoped milestone)
**Requirements:** MILE-42, MILE-43, MILE-44
**Success Criteria** (what must be TRUE):
1. `gsd-tools state migrate` imports STATE.md, ROADMAP.md (phases, plans, statuses, dependencies), DECISIONS.jsonl and phase frontmatter statuses into the store, idempotently, and reports counts; it refuses with a clear error on unparseable input and imports nothing.
2. `gsd-tools state render` writes STATE.md, ROADMAP.md and DECISIONS.md from the store with a "generated, do not edit" first line; every state write re-renders the views it changed.
3. `state load|get|patch|update|advance-plan|record-metric|update-progress|add-decision|add-blocker|resolve-blocker|record-session` keep their arguments and JSON output shape and work through the store; a write to an unknown phase or plan fails with a non-zero exit.
4. The rework of the free-model ports (commits d05abe11, 63dc3b30, de49ceed) keeps only what meets these criteria; dead markdown helpers are deleted; `npm test` is green.
5. Migration runs on a copy of a large real `.planning` tree (casino-mall) and the rendered views keep its phases, statuses and decisions.
**Plans:** TBD

#### Phase 64: Port remaining state writers and clean prose
**Goal:** `roadmap *`, `phase add|insert|remove|complete`, `roadmap-dispatch record`, decisions, execution log, checkpoints, leases, waivers and retry counters use the store; markdown patching, `atomicWriteFileSync` for state and the separate JSON/JSONL state files are gone; no prose tells an agent to hand-edit state.
**Depends on:** Phase 63
**Requirements:** MILE-42, MILE-48
**Success Criteria** (what must be TRUE):
1. Each listed command, and `milestone complete`, keeps its CLI contract and writes through the store; the state change and its run event are one transaction; ids (D-, A-, findings) are allocated by the store. No command writes STATE.md or ROADMAP.md outside the store render (63-R03, D-01); new-project and the execute-phase init run `state migrate` when the store has no `view:STATE.md`, so workflow state writes do not exit 1 (63-R05).
   - 64-NEWPROJ (owner): `/gsd:new-project` initialises the store (`state migrate` after STATE.md/ROADMAP.md are written).
   - 64-ROLLOUT (owner): `project upgrade` runs the same migrate for each registered project whose store has no `view:STATE.md`, refuses that project (not the run) when migrate refuses, includes the re-rendered views in that project's upgrade commit; a second run changes nothing; execute-phase-init auto-migrate stays as the safety net.
2. A committed review table lists every state command with its verdict (ported / deleted) and reason.
3. A grep test over `agents/`, `commands/`, `get-shit-done/workflows/` fails on any instruction to hand-edit a state file; current prose passes it.
4. `decisions amend` works for A- and D- rows; roadmap-dispatch no longer folds synonyms into "completed".
5. Owner decision 2026-12-17: token usage and the routing ledger are not moved but deleted: `token-usage-ledger.js`, the `token-usage record` and `savings report` CLI, their workflow call sites, the dead routing-ledger tests and `.planning/routing-ledger.json`. Model escalation (`routing classify-failure`, `routing escalation-decision`) stays; its `task_outcome` events go to `run_events`.
6. Owner decision 2026-12-17 (session evidence, .tmp/state-files-incidents.md): phase and plan outcome status moves to the store. The verifier records the phase verdict (passed / gaps_found / human_needed, with the verified commit) and the executor records plan completion (self-check result, commit) through a gsd-tools command; `roadmap record` and the phase gate read the store; VERIFICATION.md and SUMMARY.md keep their prose but no longer carry a status field that anything reads. CHECKPOINT/TASK-CHECKPOINT resume points and leases are store rows written in the same transaction as the event they record. OWNER-GATES.json, phase-file-claims.md and config.json stay files (no evidence of write conflicts).
7. Net line count of `get-shit-done/bin` state code is lower than on `main`; `npm test` is green.
**Plans:** TBD

#### Phase 65: Parallel dispatch and worktree reaper
**Goal:** The roadmap dispatcher returns every ready phase up to a cap, finish-first; the phase dispatcher returns every ready file-disjoint plan up to a cap; worktrees are registered in the store and orphans are reaped.
**Depends on:** Phase 64
**Requirements:** MILE-45, MILE-46, MILE-47
**Success Criteria** (what must be TRUE):
1. `roadmap-dispatch next` returns all phases whose dependencies are complete up to `parallel.max_phases` (default 2), finish-first, and reports free slots; `/gsd:execute-roadmap` prose starts the returned phases in parallel.
2. Ready plans of a phase are returned up to `parallel.max_plans` (default 2) when file-disjoint and dependency-free; the planner assigns such plans one wave; the existing overlap and lease checks stay the gate.
3. GSD-created worktrees are registered (path, branch, phase/plan, owner pid, lease); `gsd-tools worktree reap` removes clean orphans, reports dirty ones; the runner reaps at start and a rerun works when the old branch exists.
4. A synthetic roadmap with two independent phases and one dependent phase dispatches the first two together and the third after both; `npm test` is green.
**Plans:** TBD

#### Phase 66: Store backup in git
**Goal:** The whole store is backed up in git (owner request 2026-12-17, option "both"): a sorted text dump that merges and fully restores the store, plus a consistent binary snapshot.
**Depends on:** Phase 65
**Risk domains:** storage
**Success Criteria** (what must be TRUE):
1. Every store write also writes a deterministic text dump `.planning/state/<table>.jsonl` (one file per table, rows sorted by key, stable key order) in the same transaction as the views; two identical stores produce byte-identical dumps.
2. `state migrate` on a project with no store restores every table from the dump (leases, waivers, checkpoints, run events included); a test deletes the db, migrates, and compares a full table dump before and after. The dump replaces `.planning/DECISIONS.jsonl` (owner decision 2026-12-17): decisions live in the dump's decisions table, `decisions.js` stops writing DECISIONS.jsonl, migrate still imports a legacy DECISIONS.jsonl once when no dump exists, and the old file is removed in the same commit.
3. A consistent binary snapshot `.planning/gsd-state.db` is produced with `VACUUM INTO` (never a copy of the live file or WAL) at phase and milestone completion and by `gsd-tools state snapshot`; `.gitattributes` marks it binary with a merge strategy that keeps the text dump authoritative; restore prefers the dump.
4. `project upgrade` and new-project put the dump and snapshot paths under git (not ignored); npm test green; net lines kept small (no new module unless 2+ callers).
**Plans:** TBD


## Progress

| Phase | Milestone | Plans Complete | Status | Completed |
|-------|-----------|----------------|--------|-----------|
| 63 | v1.16.0 | 0/TBD | Not started | - |
| 64 | v1.16.0 | 0/TBD | Not started | - |
| 65 | v1.16.0 | 0/TBD | Not started | - |
| 66. Store backup in git | v1.16.0 | 0/0 | Not started | - |

## Decision Points

| phase | question | options | default | reversibility | record |
|---|---|---|---|---|---|
| 62 | SQLite native (`node:sqlite`) vs `better-sqlite3`? | node:sqlite / better-sqlite3 | better-sqlite3 (already a dep, used by knowledge system) | cheap | map A-01 |
| 62 | Status allow-list values (beyond PRD examples) | extend in config / hard-code | hard-code in store module (PRD: "fixed in code") | costly | map A-03 |
| 64 | Migration imports phase frontmatter statuses from `.planning/phases/*/` or only from STATE.md/ROADMAP.md? | both / STATE+ROADMAP only | both (PRD: "status fields of phase frontmatter") | costly | map A-03 |
| 64 | Rendered views committed at plan end, phase end, AND milestone end — or only phase+milestone? | all three / phase+milestone only | all three (PRD: "committed by the coordinator at plan, phase and milestone end") | cheap | map A-02 |
| 65 | Worktree registration: store path = `git rev-parse --git-common-dir`/gsd-state.db or a fixed `.gsd/state.db` under common dir? | common-dir/gsd-state.db / common-dir/.gsd/state.db | common-dir/gsd-state.db (simpler) | cheap | map A-01 |
| 65 | Reaper TTL for "owner gone" — based on lease expiry or a separate heartbeat? | lease expiry / heartbeat | lease expiry (leases already shared, have TTL) | cheap | map A-05 |

---
*Roadmap created: 2026-02-15 | Last updated: 2026-12-17 — v1.16.0 SQLite Project State started (phases 62-68, MILE-42..48 from sqlite-project-state PRD).*
