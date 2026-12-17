# Phase 62 Threat Model

**Phase:** 62-sqlite-store-foundation  
**Risk Domains:** storage, concurrency, state-management (source: config)  
**Date:** 2026-12-17

---

## Threats and Controls

| ID | Asset at Risk | Abuse Case | Worst Realistic Outcome | Control | Status |
|----|---------------|------------|-------------------------|---------|--------|
| TM-01 | `state.db` integrity | Two concurrent `BEGIN IMMEDIATE` writers race on the same row; one update lost | State corruption: phase status regresses, decision ID skipped, worktree lease overwritten | `BEGIN IMMEDIATE` + WAL mode; 5000ms busy timeout; verify with 8×50 concurrent stress test (A-62-01) | Planned |
| TM-02 | ID uniqueness | Parallel `INSERT` into `phases`/`decisions` without transaction isolation generates duplicate AUTOINCREMENT | Two callers receive same ID; downstream commands misroute, decisions overwrite | Allocation inside `BEGIN IMMEDIATE` transaction; `INTEGER PRIMARY KEY AUTOINCREMENT` guarantees uniqueness per transaction; stress test with 8 parallel callers | Planned |
| TM-03 | Status enum integrity | Caller passes "done" or "ok" instead of "completed"; synonym folded silently | Invalid status stored; queries for "completed" miss the row; rollback/forward logic breaks | CHECK constraint on each status column + application validation rejecting non-allow-listed values with clear error (no folding) | Planned |
| TM-04 | Schema migration replay | Migration script re-run (idempotency failure or manual re-run) | `schema_version` table shows duplicate version; schema diverges; rollback impossible | `schema_version` table with UNIQUE version; migrations use `INSERT OR IGNORE`; each migration is additive only (no DROP) | Planned |
| TM-05 | WAL mode starvation | High write contention causes readers to see stale data or writers to timeout | Agent reads stale phase status; dispatches wrong plan; state machine violated | WAL mode with busy_timeout=5000ms; readers never block; verify read-your-writes under load in stress test | Planned |
| TM-06 | Busy timeout exhaustion | 8 writers × 50 updates saturate lock; 5000ms timeout fires | Writer throws `SQLITE_BUSY`; transaction rolls back; operation fails silently or partial write | 5000ms from A-62-02; stress test validates no timeouts under target load; any timeout is a test failure | Planned |
| TM-07 | Lease table race | Two agents acquire lease for same phase/plan concurrently | Both agents execute same plan; file conflicts; state divergence | Lease `INSERT` inside `BEGIN IMMEDIATE`; UNIQUE constraint on (phase_id, plan_id, role); expiration TTL enforced on read | Planned |
| TM-08 | Run-event audit gap | Write succeeds but run-event insert fails (separate statement) | State changed but no audit trail; recovery impossible; legal/financial gap | Run-event insert inside SAME transaction as state change; single `BEGIN IMMEDIATE` wraps both | Planned |
| TM-09 | Migration idempotency | `gsd-tools state migrate` run twice on same project | Duplicate rows in milestones/phases/decisions; IDs shift; rendered views diverge | Migration uses `INSERT OR IGNORE` with natural keys (name, number); upsert on conflict; dry-run mode to verify | Planned |

---

## Escapes from Product Brief

| Brief Escape | Threat Model Row |
|--------------|------------------|
| "Concurrent writes must not corrupt data" (Risk Domains → Storage) | TM-01, TM-02, TM-05 |
| "ID allocation must be race-free" (Risk Domains → Concurrency) | TM-02 |
| "Status transitions must follow valid state machines" (Risk Domains → State-Management) | TM-03 |
| "Migration must be idempotent and lossless" (Risk Domains → Migration) | TM-04, TM-09 |

---

## Controls Not Applied (Proportionality)

| Control Considered | Asset Value | Decision |
|--------------------|-------------|----------|
| Full serializable isolation (SERIALIZABLE) | Phase status, plan state — medium | Rejected: WAL + IMMEDIATE + busy_timeout is SQLite's max; SERIALIZABLE not available |
| Row-level encryption for secrets | None in this phase (no secrets in state.db) | Rejected: no secrets stored per brief Security section |
| Distributed lock service | Local clone only (brief: "WAL store is local to one clone") | Rejected: out of scope |

---

## Test Assertions Required (T0 for Risk-Domain Behaviours)

| Threat | Behaviour | Mutant Name | Capture File |
|--------|-----------|-------------|--------------|
| TM-01 | 8×50 concurrent writers complete without corruption | `tm01-corruption` | `captures/tm01-corruption.json` |
| TM-02 | No duplicate IDs under concurrent allocation | `tm02-duplicate-id` | `captures/tm02-duplicate-id.json` |
| TM-03 | "done"/"ok" rejected with clear error | `tm03-synonym-rejected` | `captures/tm03-synonym-rejected.json` |
| TM-05 | Readers see latest write under WAL contention | `tm05-stale-read` | `captures/tm05-stale-read.json` |
| TM-07 | Lease uniqueness enforced under contention | `tm07-lease-race` | `captures/tm07-lease-race.json` |
| TM-08 | State change + run_event atomic in one transaction | `tm08-atomic-audit` | `captures/tm08-atomic-audit.json` |

Each mutant is applied in a throwaway worktree; the test must go RED. No green re-run required (rigour.md rule 7).