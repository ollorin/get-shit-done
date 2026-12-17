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
- 🚧 **v1.16.0 SQLite Project State** — Phases 62-68 (in progress)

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

Full details: `.planning/milestones/v1.15.0-ROADMAP.md`

</details>

### 🚧 v1.16.0 SQLite Project State (In Progress)

**Milestone Goal:** Move GSD project state into one SQLite store shared by all worktrees, port or delete the markdown-patching gsd-tools commands, make parallel phases/plans a reliably planned and dispatched default with balance, and add a worktree reaper. Design: simple, elegant, no over-engineering.

**Granularity:** Standard (5-8 phases) → 7 phases derived from 7 User Stories.

#### Phase 62: SQLite Store Foundation
**Goal:** A transactional SQLite store with WAL mode, immediate transactions, store-allocated IDs, and allow-listed status enums exists and passes concurrency stress tests.
**Depends on:** Nothing (first phase of milestone)
**Requirements:** MILE-42 (core)
**Success Criteria** (what must be TRUE):
1. Store opens in WAL mode with busy timeout; `BEGIN IMMEDIATE` transactions complete under contention from 8 parallel writers × 50 updates each.
2. Schema created with tables for milestones, phases, plans, decisions, run-events, leases, worktrees, checkpoints, waivers; migrations versioned.
3. IDs for decisions, phases, plans, findings allocated by store; concurrent callers never receive duplicates.
4. Status values are an allow-list; synonyms ("done", "ok") are rejected with a clear error, never folded into "completed".
**Risk domains:** storage, concurrency, state-management
**Rigour:** standard
**Plans:** 4 planned
- [x] 62-01: Store foundation (schema, WAL, transactions, status validation) — **COMPLETE**
- [ ] 62-02: Entity CRUD operations with prepared statements
- [ ] 62-03: Concurrency stress tests (8×50 parallel writers)
- [ ] 62-04: Integration with existing knowledge-db patterns

#### Phase 63: State Command Surface
**Goal:** All state commands (`state *`, `roadmap *`, `phase add|insert|remove|complete`, `roadmap-dispatch`) read and write the store, not markdown or JSON files.
**Depends on:** Phase 62
**Requirements:** MILE-42 (command integration)
**Success Criteria** (what must be TRUE):
1. Every state command reads/writes the store; `atomicWriteFileSync` is no longer used for state.
2. Commands address phases and plans by store ID; a write targeting an unknown ID fails with a clear error.
3. A state change and its run event commit in the same transaction; resume/checkpoint state written in that transaction.
**Risk domains:** storage, state-management
**Rigour:** standard
**Plans:** 4 plans
- [x] 63-01: Store CRUD helpers + state get/set/advance-phase/advance-plan ported to store
- [ ] 63-02: Phase/roadmap CRUD (add/insert/remove/complete) ported to store
- [ ] 63-03: roadmap-dispatch next + decisions/execution-log/leases/waivers/checkpoints ported to store
- [ ] 63-04: state render + API tests for all ported commands + cleanup verification

#### Phase 64: Migration & Rendered Views
**Goal:** `gsd-tools state migrate` imports existing state idempotently; `gsd-tools state render` writes generated STATE.md/ROADMAP.md/DECISIONS.md; round-trip and stale-view checks pass.
**Depends on:** Phases 62, 63
**Requirements:** MILE-43, MILE-44
**Success Criteria** (what must be TRUE):
1. `gsd-tools state migrate` imports STATE.md, ROADMAP.md, DECISIONS.jsonl, JSON/JSONL state files, and phase frontmatter statuses idempotently; reports what was imported.
2. `gsd-tools state render` writes STATE.md, ROADMAP.md, DECISIONS.md from the store marked "generated, do not edit".
3. A check fails when a committed rendered view differs from what the store renders at that point (stale or hand-edited view).
4. Deleting the store and re-running migration on committed views restores identical state.
**Risk domains:** migration, storage
**Rigour:** standard
**Plans:** TBD (≈3-4 plans)

#### Phase 65: Worktree Registry & Reaper
**Goal:** Every GSD-created worktree is registered in the store; `gsd-tools worktree reap` removes clean orphans, reports dirty ones, and the runner reaps at start so a rerun after a killed run starts cleanly.
**Depends on:** Phases 62, 64 (shared store location proven by migration)
**Requirements:** MILE-45
**Success Criteria** (what must be TRUE):
1. Every worktree GSD creates is registered in the store with owner, branch, phase/plan, and lease.
2. `gsd-tools worktree reap` removes a registered worktree when its owner is gone and branch has no unmerged work; dirty orphans are reported, not deleted.
3. The runner calls the reaper at start; a rerun after a killed run creates its worktree even when the old branch exists.
4. No new worktree is created while an unreaped orphan exists.
**Risk domains:** concurrency, migration, parallelism
**Rigour:** standard
**Plans:** TBD (≈3-4 plans)

#### Phase 66: Parallel Phase Dispatcher
**Goal:** `roadmap-dispatch next` returns all ready phases up to `parallel.max_phases`, finish-first, with overlap detection; `/gsd:execute-roadmap` starts them in parallel.
**Depends on:** Phases 62, 63, 64
**Requirements:** MILE-46
**Success Criteria** (what must be TRUE):
1. `roadmap-dispatch next` returns all phases whose dependencies are complete, up to `parallel.max_phases`, and reports free slots.
2. Finish-first: a started phase consumes free slots before a new phase starts.
3. Phases with overlapping declared file claims are not dispatched together.
4. Given a synthetic roadmap with two independent phases and one depending on both, the first two run concurrently and the third runs after both.
**Risk domains:** parallelism, concurrency
**Rigour:** standard
**Plans:** TBD (≈3-4 plans)

#### Phase 67: Parallel Plan Dispatcher
**Goal:** The planner always assigns parallel waves for file-disjoint, dependency-free plans; the checker flags unjustified serialization; the dispatcher hands out ready plans up to `parallel.max_plans` with overlap and lease gates intact.
**Depends on:** Phases 62, 63, 66
**Requirements:** MILE-47
**Success Criteria** (what must be TRUE):
1. The planner always assigns waves; file-disjoint, dependency-free plans share a wave.
2. The plan checker flags a plan set that serialises independent, file-disjoint plans without a stated reason.
3. The dispatcher returns every ready plan of the phase up to `parallel.max_plans`; overlap and lease checks remain the gate.
**Risk domains:** parallelism, concurrency
**Rigour:** standard
**Plans:** TBD (≈2-3 plans)

#### Phase 68: Command Review & Prose Cleanup
**Goal:** Every state command reviewed (reuse/rewrite/delete) with a committed table; markdown-patching code and JSON/JSONL state files deleted; no hand-edit prose remains; `decisions amend` works for A- and D- rows.
**Depends on:** Phases 62-67
**Requirements:** MILE-48
**Success Criteria** (what must be TRUE):
1. A review table is committed listing each state command, its verdict (reuse/rewrite/delete), and reason.
2. `atomicWriteFileSync` is no longer used for state; separate JSON/JSONL state files are removed.
3. No workflow or agent prose instructs a hand edit of STATE.md, ROADMAP.md, DECISIONS, or JSON state files; a grep test fails on any new such instruction.
4. `decisions amend` works for A- rows as well as D- rows through the store.
**Risk domains:** state-management, migration
**Rigour:** standard
**Plans:** TBD (≈3-4 plans)

## Progress

| Phase | Milestone | Plans Complete | Status | Completed |
|-------|-----------|----------------|--------|-----------|
| 62 | v1.16.0 | 1/4 | In progress | 2026-12-17 |
| 63 | v1.16.0 | 1/4 | In progress | 2026-12-17 |
| 64 | v1.16.0 | 0/TBD | Not started | - |
| 65 | v1.16.0 | 0/TBD | Not started | - |
| 66 | v1.16.0 | 0/TBD | Not started | - |
| 67 | v1.16.0 | 0/TBD | Not started | - |
| 68 | v1.16.0 | 0/TBD | Not started | - |

## Decision Points

| phase | question | options | default | reversibility | record |
|---|---|---|---|---|---|
| 62 | SQLite native (`node:sqlite`) vs `better-sqlite3`? | node:sqlite / better-sqlite3 | better-sqlite3 (already a dep, used by knowledge system) | cheap | map A-01 |
| 62 | Status allow-list values (beyond PRD examples) | extend in config / hard-code | hard-code in store module (PRD: "fixed in code") | costly | map A-03 |
| 64 | Migration imports phase frontmatter statuses from `.planning/phases/*/` or only from STATE.md/ROADMAP.md? | both / STATE+ROADMAP only | both (PRD: "status fields of phase frontmatter") | costly | map A-03 |
| 64 | Rendered views committed at plan end, phase end, AND milestone end — or only phase+milestone? | all three / phase+milestone only | all three (PRD: "committed by the coordinator at plan, phase and milestone end") | cheap | map A-02 |
| 65 | Worktree registration: store path = `git rev-parse --git-common-dir`/gsd-state.db or a fixed `.gsd/state.db` under common dir? | common-dir/gsd-state.db / common-dir/.gsd/state.db | common-dir/gsd-state.db (simpler) | cheap | map A-01 |
| 65 | Reaper TTL for "owner gone" — based on lease expiry or a separate heartbeat? | lease expiry / heartbeat | lease expiry (leases already shared, have TTL) | cheap | map A-05 |
| 66 | Phase cap default: 2 (from A-05) — should it be per-milestone or global? | per-milestone / global | per-milestone (config key) | cheap | map A-05 |
| 66 | Overlap detection: exact path match or prefix (directory) match? | exact / prefix | prefix (directory) — safer for partial overlaps | costly | new |
| 67 | Plan wave assignment: only file-disjoint, or also consider declared `depends_on`? | both / depends_on only | both (PRD: "plans without dependencies and with disjoint files share a wave") | costly | new |
| 68 | `decisions amend` for A- rows: same command signature or a new subcommand? | same command / new subcommand | same command (PRD: "`decisions amend` works for A- rows as well") | cheap | new |

---
*Roadmap created: 2026-02-15 | Last updated: 2026-12-17 — v1.16.0 SQLite Project State started (phases 62-68, MILE-42..48 from sqlite-project-state PRD).*
