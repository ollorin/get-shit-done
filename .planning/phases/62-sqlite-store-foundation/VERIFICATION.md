## VERIFICATION REPORT: Phase 62 SQLite Store Foundation

**Phase:** 62-sqlite-store-foundation
**Plans verified:** 3 (62-01, 62-02, 62-03)
**Rigour:** standard
**Risk domains:** storage, concurrency, state-management
**Overall:** ISSUES FOUND — 14 blockers, 6 warnings, 4 info

---

### Coverage Summary

| Requirement | Plans | Status |
|-------------|-------|--------|
| MILE-42 | 01, 02, 03 | Partially covered — gaps in concurrency stress test, lease CRUD, run_event CRUD |

---

### Plan Summary

| Plan | Tasks | Files | Wave | Lines | Status |
|------|-------|-------|------|-------|--------|
| 62-01 | 5 | 5 | 1 | 249 | Issues |
| 62-02 | 3 | 2 | 2 | 195 | Issues |
| 62-03 | 5 | 5 | 3 | 232 | Issues |

---

## BLOCKERS (must fix before execution)

### 1. [dependency_correctness] Phase 62 requires 4 plans but only 3 exist
- **Description:** Phase goal requires "passes concurrency stress tests" (success criteria 1: 8×50 parallel writers). Plan 04 for concurrency stress test is missing. Roadmap says "≈3-4 plans" — 3 plans exist but concurrency test not covered.
- **Phase:** 62
- **Fix:** Add Plan 62-04 for concurrency stress test (8 parallel writers × 50 updates, read-your-writes under WAL, lease race, busy timeout validation) or expand Plan 03 to include it.

### 2. [task_completeness] All 13 tasks missing `<automated>` verify commands
- **Description:** gsd-tools plan-structure check reports all 13 tasks across 3 plans have `<verify>` but no `<automated>` element. Dimension 9 requires `<automated>` command or Wave 0 dependency.
- **Plans:** 62-01 (5 tasks), 62-02 (3 tasks), 62-03 (5 tasks)
- **Fix:** Add `<automated>` element to each task's `<verify>` with runnable test command (e.g., `node scripts/run-tests.js --file tests/store/errors.test.js`).

### 3. [verification_derivation] Plan 01 Task 4 openStore() doesn't auto-migrate but Plan 03 expects it
- **Description:** Plan 01 Task 4 action says "schema applied via db.exec" — no migrate() call. Plan 03 Task 2 acceptance row 141: "openStore() automatically migrates". Direct contradiction.
- **Plans:** 62-01, 62-03
- **Fix:** Plan 01 Task 4 must add `store.migrate()` call in openStore() or Store constructor; Plan 03 acceptance row 141 then satisfied.

### 4. [task_completeness] Plan 01 Task 5 runInTransaction implementation pattern is broken
- **Description:** Action describes `db.transaction(() => { db.prepare('BEGIN IMMEDIATE').run(); return fn(); })` — but better-sqlite3's db.transaction() begins a DEFERRED transaction; nesting BEGIN IMMEDIATE throws "cannot start a transaction within a transaction".
- **Plan:** 62-01, Task 5
- **Fix:** Implement correct pattern: `db.prepare('BEGIN IMMEDIATE').run(); try { result = fn(); db.prepare('COMMIT').run(); } catch { db.prepare('ROLLBACK').run(); throw; }` or use `db.transaction(fn, {exclusive: true})` if supported.

### 5. [requirement_coverage] Plan 02 imports from non-existent lib/store/db.js
- **Description:** Plan 02 Task 1 action says "Imports openStore, withImmediateTxn, withReadTxn from lib/store/db.js" — but Plan 01 exports runInTransaction from lib/store/transaction.js and Store/openStore/closeStore from lib/store/index.js. No db.js module exists.
- **Plans:** 62-01, 62-02
- **Fix:** Plan 01 must export withImmediateTxn/withReadTxn (wrappers around runInTransaction) from index.js or transaction.js; Plan 02 must import from correct module.

### 6. [context_compliance] Plans cite A-62-01, A-62-02, A-62-03 but DECISIONS.jsonl has only A-01..A-07
- **Description:** Decision ledger check fails: `unknown: ["A-62"]`. CONTEXT.md references A-62-01 (concurrency test params), A-62-02 (busy timeout), A-62-03 (migration naming) but these don't exist in DECISIONS.jsonl.
- **Plans:** 62-01, 62-02, 62-03
- **Fix:** Either add A-62-01/02/03 to DECISIONS.jsonl via decision process, or change plan references to existing A-01..A-07 IDs.

### 7. [threat_model] TM-02 (ID uniqueness): No concurrent stress test for AUTOINCREMENT
- **Description:** Threat Model TM-02 requires "stress test with 8 parallel callers" for ID uniqueness under BEGIN IMMEDIATE. No plan includes this test. Phase success criteria 1 explicitly requires 8×50 concurrent writers.
- **Plans:** All
- **Fix:** Add concurrency stress test (Plan 04 or in Plan 03 integration test) with 8 parallel writers inserting milestones/phases, verify no duplicate IDs.

### 8. [threat_model] TM-03 (Status enum): No DB CHECK constraint rejection test
- **Description:** TM-03 control: "CHECK constraint on each status column + application validation". Plan 01 acceptance rows 149-161 test CHECK constraints only for valid inserts. No test that invalid status ("done", "ok") throws CHECK constraint error at DB level.
- **Plan:** 62-01
- **Fix:** Add acceptance rows testing INSERT with invalid status throws SQLite CHECK constraint error (not just application validation).

### 9. [threat_model] TM-05 (WAL starvation): No read-your-writes under contention test
- **Description:** TM-05 requires "verify read-your-writes under load in stress test". No plan includes this test. Phase success criteria mentions writers but not readers.
- **Plans:** All
- **Fix:** Add test: writer updates phase status, concurrent reader immediately sees new value under WAL contention.

### 10. [threat_model] TM-06 (Busy timeout): 8×50 stress test missing from acceptance rows
- **Description:** Phase success criteria 1: "8 parallel writers × 50 updates each". Plan 01 Task 4 acceptance row 189 tests busy_timeout=5000 pragma but not the stress test itself.
- **Plans:** All
- **Fix:** Add acceptance row for 8×50 concurrent stress test completing without SQLITE_BUSY timeouts.

### 11. [threat_model] TM-07 (Lease race): Leases table created but no CRUD or concurrent test
- **Description:** Plan 01 creates leases table with UNIQUE(phase_id, plan_id, role). Plan 02 doesn't implement leases. Plan 03 migration creates leases but no entity functions. TM-07 requires concurrent lease acquisition test.
- **Plans:** 62-01, 62-02, 62-03
- **Fix:** Add lease CRUD functions (acquire, release, isActive) in Plan 02 or 03; add concurrent lease test for TM-07.

### 12. [threat_model] TM-08 (Run-event atomic): run_events table exists but no CRUD; integration test asserts atomicity not implemented
- **Description:** Plan 01 creates run_events table. Plan 03 integration test acceptance row 228: "run_event recorded in same transaction as phase create". But no createPhase function emits run_event; no run_event CRUD in any plan.
- **Plans:** 62-01, 62-02, 62-03
- **Fix:** Add run_event CRUD (create, list by phase/plan) in Plan 02 or 03; modify createPhase to accept optional run_event data and insert in same transaction.

### 13. [threat_model] TM-09 (Migration idempotency): Runner idempotency tested but not data migration idempotency
- **Description:** TM-09 control: "Migration uses INSERT OR IGNORE with natural keys (name, number); upsert on conflict". Plan 03 tests runner idempotency (schema_version) but not data idempotency for milestones/phases/decisions.
- **Plans:** 62-03
- **Fix:** Add acceptance rows for data migration idempotency: re-running migration on existing milestones/phases doesn't duplicate.

### 14. [scope_sanity] Plan 01 at line cap (249 lines, cap 250) with 5 tasks
- **Description:** Plan 01 has 249 lines (cap 250 for standard rigour), 5 tasks (target 2-3). Plan 03 has 232 lines. Both at capacity — quality degradation risk.
- **Plans:** 62-01, 62-03
- **Fix:** Split Plan 01 into 01a (schema + errors + status) and 01b (index + transaction); or move concurrency stress to separate Plan 04.

---

## WARNINGS (should fix)

### 15. [verification_derivation] Plan 01 Task 3 acceptance row 162 checks FK index existence not usage
- **Plan:** 62-01, Task 3
- **Fix:** Add EXPLAIN QUERY PLAN verification that indexes are actually used.

### 16. [task_completeness] Plan 02 createMilestone/createPhase return ID but acceptance doesn't verify positive integer
- **Plan:** 62-02, Tasks 1-2
- **Fix:** Add assertion: returned ID > 0.

### 17. [testing_mandate] Plan 02 validation only at application layer; no DB CHECK constraint test
- **Plan:** 62-02, Tasks 1-2
- **Fix:** Add acceptance row testing INSERT/UPDATE with invalid status throws at DB level (CHECK constraint).

### 18. [satisfiable_expectations] Plan 03 verify commands use `node scripts/run-tests.js --file` but script not confirmed to support --file
- **Plan:** 62-03, all tasks
- **Fix:** Verify test runner supports --file flag or use `node --test` directly.

### 19. [file_size_routing] Plan 01 Task 3 schema.sql estimated 200 lines — single file near 500 LOC ceiling
- **Plan:** 62-01, Task 3
- **Fix:** Acceptable if no decomposition needed; monitor in execution.

### 20. [logical_cohesion] Plan 03 Task 2 resolves store path, registers migration, calls migrate() — multiple responsibilities
- **Plan:** 62-03, Task 2
- **Fix:** Consider splitting: resolveStorePath is distinct from migration registration.

---

## INFO (suggestions)

### 21. [traceability] Consider extracting schema_version table to migration 000 for cleaner versioning
- **Plan:** 62-01

### 22. [context_compliance] Phase CRUD risk_domains field accepts free text — should validate against brief's risk domains
- **Plan:** 62-02

### 23. [plan_artifacts] state render/checkpoint stubs — consider // TODO(Phase 63) comments
- **Plan:** 62-03

### 24. [dependency_correctness] Wave assignment: Plan 02 depends on 01, Plan 03 depends on 01,02 — correct but wave 3 for 03 means serial execution; consider if 02 and 03 could share wave 2 if file-disjoint

---

## Dimension 9: Automated Verify Assessment

| Task | Plan | Wave | Automated Command | Status |
|------|------|------|-------------------|--------|
| Task 1 | 62-01 | 1 | MISSING | ❌ |
| Task 2 | 62-01 | 1 | MISSING | ❌ |
| Task 3 | 62-01 | 1 | MISSING | ❌ |
| Task 4 | 62-01 | 1 | MISSING | ❌ |
| Task 5 | 62-01 | 1 | MISSING | ❌ |
| Task 1 | 62-02 | 2 | MISSING | ❌ |
| Task 2 | 62-02 | 2 | MISSING | ❌ |
| Task 3 | 62-02 | 2 | MISSING | ❌ |
| Task 1 | 62-03 | 3 | MISSING | ❌ |
| Task 2 | 62-03 | 3 | MISSING | ❌ |
| Task 3 | 62-03 | 3 | MISSING | ❌ |
| Task 4 | 62-03 | 3 | MISSING | ❌ |
| Task 5 | 62-03 | 3 | MISSING | ❌ |

**Sampling:** All 3 waves: 0/13 verified → ❌ FAIL
**Wave 0:** No Wave 0 test tasks defined → ❌ MISSING
**Overall:** ❌ FAIL — all tasks need `<automated>` verify command

---

## Dimension 15: Satisfiable Expectations

### Checks run against plan declarations:

| Expectation | Plan | Task | Satisfiable? | Issue |
|-------------|------|------|--------------|-------|
| `node scripts/run-tests.js --file tests/store/errors.test.js` | 62-01 | 1 | ❓ Unknown | Test runner script not verified to exist/support --file |
| `node --test --test-name-pattern="milestone"` | 62-02 | 1 | ⚠️ Warning | Node test runner pattern matching may not match custom test names |
| `ls -la lib/store/migrations/002_entity_helpers.sql` | 62-02 | 3 | ✅ Yes | File existence check is satisfiable |
| `node scripts/run-tests.js --file tests/store/migrate.test.js` | 62-03 | 1 | ❓ Unknown | Same as above |
| `node bin/gsd-tools.js state migrate` | 62-03 | 3 | ✅ Yes | CLI command test is satisfiable if binary exists |

**Open Probes in RESEARCH.md:** No RESEARCH.md exists for this phase — not a finding since research was skipped (auto mode).

---

## Dimension 16: Traceability

**PRD:** `.planning/prds/pending/sqlite-project-state.md` → US-1 maps to MILE-44 → Phase 62

| PRD Criterion | Covered | By Plan/Task |
|---------------|---------|--------------|
| WAL mode with busy timeout | ✅ | 62-01 Task 4 |
| BEGIN IMMEDIATE transactions | ✅ | 62-01 Task 5 |
| 9 tables with constraints | ✅ | 62-01 Task 3 |
| Store-allocated IDs (AUTOINCREMENT) | ✅ | 62-02 Tasks 1-2 |
| Status allow-list, synonyms rejected | ✅ | 62-01 Task 2, 62-02 Tasks 1-2 |
| Migration versioning | ✅ | 62-03 Task 1 |
| Worktree path resolution | ✅ | 62-03 Task 2 |
| CLI command stubs | ✅ | 62-03 Task 3 |
| **Concurrency stress test (8×50)** | ❌ | **Missing — no plan covers** |
| **Lease CRUD** | ❌ | **Missing** |
| **Run-event CRUD** | ❌ | **Missing** |

**Uncovered criteria without reason:** Concurrency stress test, lease CRUD, run-event CRUD — these are explicit in phase success criteria but not covered by any plan.

---

## Dimension 17: Rule Binding (Standard Rigour)

**Risk-domain tasks (storage, concurrency, state-management) must carry `Rules applied:` with concrete instance.**

| Plan | Task | Risk Domain | Rules Applied Present? | Instance Complete? |
|------|------|-------------|------------------------|-------------------|
| 62-01 | 1 (errors) | storage | ✅ | ✅ (TM-04, TM-09 cited) |
| 62-01 | 2 (status) | state-management | ✅ | ✅ (TM-03 cited) |
| 62-01 | 3 (schema) | storage, concurrency, state-management | ✅ | ✅ (TM-01..04, 07, 08 cited) |
| 62-01 | 4 (index) | storage, concurrency | ✅ | ✅ (A-62-02, TM-01, 06 cited) |
| 62-01 | 5 (transaction) | concurrency | ✅ | ⚠️ Pattern described is broken (see blocker #4) |
| 62-02 | 1 (milestone) | state-management | ✅ | ✅ (TM-02, TM-03 cited) |
| 62-02 | 2 (phase) | state-management | ✅ | ✅ (TM-02, TM-03 cited) |
| 62-02 | 3 (migration) | migration | ⚠️ | No threat model refs |
| 62-03 | 1 (migrate) | migration | ✅ | ✅ (TM-04, TM-09 cited) |
| 62-03 | 2 (index update) | storage, concurrency | ✅ | ✅ (A-01, TM-04 cited) |
| 62-03 | 3 (CLI) | integration | ⚠️ | No threat model refs |
| 62-03 | 4 (migrate tests) | migration | ✅ | ✅ (TM-04, TM-09 cited) |
| 62-03 | 5 (integration) | all | ✅ | ✅ (TM-01, 03, 04, 07, 08 cited) |

**Consumers list check (for tasks changing function results/error contracts/stored shapes):**
- Plan 01 Task 4: Store class exports — consumers: Plan 02 entities, Plan 03 migrate/index, Phase 63 commands. Not listed in Rules applied.
- Plan 01 Task 5: runInTransaction — consumers: Plan 02 entities (withImmediateTxn), Plan 03 migrate. Not listed.
- Plan 02 Tasks 1-2: CRUD functions — consumers: Plan 03 integration, Phase 63 commands. Not listed.

---

## RECOMMENDATION

**14 blockers require revision before execution.** Return to planner with this feedback.

Priority fixes:
1. Add missing Plan 04 (concurrency stress test) or expand Plan 03
2. Add `<automated>` verify commands to all 13 tasks
3. Fix Plan 01 Task 4 to auto-migrate (align with Plan 03)
4. Fix Plan 01 Task 5 runInTransaction implementation pattern
5. Fix Plan 02 import from non-existent lib/store/db.js
6. Resolve A-62 decision references vs DECISIONS.jsonl
7. Add missing Threat Model tests (TM-02, TM-03 DB-level, TM-05, TM-06, TM-07, TM-08, TM-09 data)

---

*Verification completed: 2026-12-17*
*Checker: gsd-plan-checker (risk lens + full dimensions)*