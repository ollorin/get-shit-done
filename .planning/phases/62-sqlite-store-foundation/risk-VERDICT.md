---
verdict: revise
plan: risk
required_changes:
  - "blocker: [62-01] Task 4 openStore() does not call migrate() automatically — integration test assumes auto-migrate but acceptance rows don't cover it; Store constructor must call migrate() on open"
  - "blocker: [62-01] Task 5 runInTransaction implementation pattern is wrong — better-sqlite3 db.transaction() uses DEFERRED; the plan describes a pattern that nests BEGIN which will throw. Must implement correct BEGIN IMMEDIATE wrapper"
  - "blocker: [62-02] Task 1 milestone CRUD uses withImmediateTxn/withReadTxn but these don't exist in Plan 01 exports — Plan 01 exports runInTransaction, not withImmediateTxn/withReadTxn. Plan 02 imports from non-existent lib/store/db.js"
  - "blocker: [62-02] Task 3 migration 002_entity_helpers.sql — migration naming convention A-62-03 says {version}_{description}.sql but 002 uses numeric prefix without description; must be 002_entity_helpers.sql per A-62-03 or plan must update convention"
  - "blocker: [62-03] Task 1 registerMigration called at module load time from lib/store/index.js — but Plan 01 lib/store/index.js doesn't import migrate.js or register v1; circular dependency risk"
  - "blocker: [62-03] Task 2 resolveStorePath uses git rev-parse --git-common-dir — A-01 in CONTEXT.md says gsd-state.db, ROADMAP decision says gsd-state.db; plan says .planning/state.db fallback. Must align: common-dir/gsd-state.db"
  - "blocker: [62-03] Task 3 state render/checkpoint stubs print TODO but acceptance rows don't verify stderr/stdout separation — commands must exit 0 on success, non-zero on error with message to stderr per acceptance row 172"
  - "blocker: [62-01] Threat Model TM-02 (ID uniqueness) — Plan 01 acceptance rows don't test AUTOINCREMENT uniqueness under concurrent BEGIN IMMEDIATE; need concurrent stress test for IDs"
  - "blocker: [62-01] Threat Model TM-03 (Status enum) — Plan 01 tests "done"/"ok" rejection but TM-03 requires CHECK constraint + application validation; acceptance rows test only application layer, need DB CHECK constraint test"
  - "blocker: [62-01] Threat Model TM-04 (Migration replay) — Plan 03 has migration idempotency tests but Plan 01 schema_version table creation not tested for UNIQUE constraint + INSERT OR IGNORE pattern"
  - "blocker: [62-01] Threat Model TM-05 (WAL starvation) — No test for readers seeing latest write under WAL contention (tm05-stale-read mutant)"
  - "blocker: [62-01] Threat Model TM-06 (Busy timeout) — Plan 01 tests BusyTimeoutError on SQLITE_BUSY but stress test (8×50) not in any plan acceptance rows"
  - "blocker: [62-02] Threat Model TM-07 (Lease race) — Plan 02 doesn't implement leases; leases created in Plan 03 migration but no concurrent lease test in Plan 02 or 03"
  - "blocker: [62-03] Threat Model TM-08 (Run-event atomic) — Plan 03 integration test acceptance row 228 asserts atomic state+event but no entity creates run_event; run_events table created in Plan 01 but no CRUD in any plan"
  - "blocker: [62-03] Threat Model TM-09 (Migration idempotency) — Plan 03 migration tests cover runner idempotency but not data migration idempotency (INSERT OR IGNORE with natural keys)"
  - "warning: [62-01] Task 3 schema.sql acceptance row 162 checks FK indexes exist but doesn't verify they are actually used by query planner — add EXPLAIN QUERY PLAN test"
  - "warning: [62-02] Task 1/2 createMilestone/createPhase return number (ID) but acceptance rows don't verify ID is positive integer > 0, only that it auto-increments"
  - "warning: [62-02] Task 1/2 validation only at application layer — CHECK constraints in schema.sql (Plan 01) are the true guard; acceptance rows don't test DB-level CHECK constraint rejection"
  - "warning: [62-03] Task 4/5 test files created but Plan 01 test infrastructure (scripts/run-tests.js) not confirmed to support --file flag; verify command works"
  - "warning: [62-03] Task 2 openStore() automatically migrates (acceptance row 141) but Plan 01 openStore() doesn't call migrate(); contradiction between plans"
  - "info: [62-01] Consider extracting schema_version table creation to separate migration 000 for cleaner versioning"
  - "info: [62-02] Phase CRUD risk_domains field accepts free text — should validate against known risk domains from brief"
  - "info: [62-03] state render/checkpoint stubs in Phase 62 but full impl in Phase 63/64 — acceptable as stubs but consider marking as @deprecated or // TODO(Phase 63)"
---

# Adversarial Review Verdict: Lens risk

## Flaws

| # | Flaw | Severity | Rebuttal | Kept |
|---|------|----------|----------|------|
| 1 | Plan 01 Task 4 openStore() doesn't call migrate() but Plan 03 Task 2 acceptance row 141 expects it | blocker | Plan 01 action says "schema applied via db.exec" not migrate(); Plan 03 assumes auto-migrate. Contradiction. | Yes |
| 2 | Plan 01 Task 5 runInTransaction uses pattern that nests BEGIN inside db.transaction() — will throw "cannot start a transaction within a transaction" | blocker | better-sqlite3 db.transaction() begins DEFERRED; explicit BEGIN IMMEDIATE inside nests. Must use db.prepare('BEGIN IMMEDIATE').run() / COMMIT / ROLLBACK manually | Yes |
| 3 | Plan 02 Task 1 imports from lib/store/db.js (withImmediateTxn, withReadTxn) but Plan 01 exports runInTransaction from lib/store/transaction.js and lib/store/index.js | blocker | Plan 01 frontmatter exports: Store, openStore, closeStore from index.js; runInTransaction from transaction.js. No db.js module exists. | Yes |
| 4 | Plan 02 Task 3 migration naming: A-62-03 says {version}_{description}.sql; 002_entity_helpers.sql uses numeric prefix | blocker | Plan 02 uses 002_entity_helpers.sql which matches {version}_{description} if version=002. But A-62-03 example shows 001_initial_schema.sql — 002_entity_helpers.sql is consistent. REBUTTAL: This is actually consistent. | No |
| 5 | Plan 03 Task 1 registerMigration called at module load from lib/store/index.js — but Plan 01 lib/store/index.js doesn't import migrate.js | blocker | Plan 01 index.js action doesn't mention importing migrate.js or registering v1. Plan 03 says "v1 migration registered at module load: registerMigration(1, (db) => db.exec(fs.readFileSync(schemaPath)))". Circular: index.js needs migrate.js, migrate.js needs index.js for schema path. | Yes |
| 6 | Plan 03 Task 2 resolveStorePath fallback is cwd/.planning/state.db but CONTEXT.md A-01 and ROADMAP decision say common-dir/gsd-state.db | blocker | CONTEXT.md: "Store path = git rev-parse --git-common-dir/gsd-state.db". ROADMAP decision A-01: "common-dir/gsd-state.db (simpler)". Plan 03 uses different filename and fallback. | Yes |
| 7 | Plan 03 Task 3 state render/checkpoint acceptance rows don't verify stderr for errors — row 172 says "stderr.includes('migration')" but stubs print to stdout | blocker | Acceptance row 172 expects stderr for migration error but stubs (rows 170-171) print TODO to stdout. Error handling not specified for stubs. | Yes |
| 8 | Threat Model TM-02 (ID uniqueness) — no concurrent stress test for AUTOINCREMENT under BEGIN IMMEDIATE in any plan | blocker | TM-02 requires "stress test with 8 parallel callers". Plan 04 is concurrency stress but not in these 3 plans. Phase goal says "passes concurrency stress tests" — Plan 04 missing? | Yes |
| 9 | Threat Model TM-03 (Status enum) — Plan 01 tests only application validation, not DB CHECK constraint rejection | blocker | TM-03 control: "CHECK constraint on each status column + application validation". Plan 01 acceptance rows 149-161 test CHECK constraints but only for valid inserts; no test that invalid status throws CHECK constraint error at DB level. | Yes |
| 10 | Threat Model TM-05 (WAL starvation) — no test for read-your-writes under WAL contention (tm05-stale-read mutant) | blocker | TM-05 requires "verify read-your-writes under load in stress test". No plan includes this test. Phase success criteria 1 says "8 parallel writers × 50 updates each" but no reader test. | Yes |
| 11 | Threat Model TM-06 (Busy timeout) — 8×50 stress test not in acceptance rows of any plan | blocker | Phase success criteria 1 explicitly: "8 parallel writers × 50 updates each". Plan 01 Task 4 acceptance row 189 tests busy_timeout=5000 but not the stress test. | Yes |
| 12 | Threat Model TM-07 (Lease race) — leases table created in Plan 01 but no CRUD in Plan 02 or 03; no concurrent lease test | blocker | TM-07 control: "Lease INSERT inside BEGIN IMMEDIATE; UNIQUE constraint on (phase_id, plan_id, role)". Plan 03 migration creates leases table but no entity functions for leases. | Yes |
| 13 | Threat Model TM-08 (Run-event atomic) — run_events table created but no CRUD; integration test row 228 asserts atomicity but no code produces run_event | blocker | Plan 03 integration test acceptance row 228: "run_event recorded in same transaction as phase create". But no createPhase function emits run_event; no run_event CRUD in any plan. | Yes |
| 14 | Threat Model TM-09 (Migration idempotency) — runner idempotency tested but not data migration idempotency (natural key upsert) | blocker | TM-09 control: "Migration uses INSERT OR IGNORE with natural keys (name, number); upsert on conflict". Plan 03 tests runner idempotency (schema_version) but not data idempotency for milestones/phases. | Yes |
| 15 | Plan 01 Task 3 acceptance row 162 checks FK indexes exist but not that query planner uses them | warning | Index existence != index usage. Add EXPLAIN QUERY PLAN verification. | Yes |
| 16 | Plan 02 Task 1/2 create functions return ID but acceptance only checks auto-increment, not positive integer > 0 | warning | AUTOINCREMENT could theoretically return 0 (though unlikely). Explicit positive check is cheap. | Yes |
| 17 | Plan 02 validation only at application layer — DB CHECK constraints are true guard; no test that invalid status throws at DB level | warning | Plan 01 tests CHECK constraints (rows 159-161) but only valid inserts. Plan 02 should test DB-level rejection for invalid status on INSERT/UPDATE. | Yes |
| 18 | Plan 03 verify commands use `node scripts/run-tests.js --file` but Plan 01 doesn't confirm this script exists or supports --file | warning | If test runner doesn't support --file, all verify commands fail. Need to verify or use `node --test` directly. | Yes |
| 19 | Plan 03 Task 2 acceptance row 141 says openStore() auto-migrates but Plan 01 Task 4 doesn't implement this | warning | Direct contradiction between plans. Plan 01 must add migrate() call in openStore() or Store constructor. | Yes |
| 20 | Plan 01 schema_version table created but no test for UNIQUE constraint + INSERT OR IGNORE pattern | info | TM-04 requires this. Plan 03 tests it for migration runner but not for initial schema_version creation. | Yes |
| 21 | Plan 02 phase CRUD risk_domains field free text — should validate against known risk domains from brief | info | Brief lists: storage, concurrency, state-management, migration, integration. Validation would catch typos. | No |
| 22 | Plan 03 state render/checkpoint stubs — consider marking with deprecation comment for Phase 63/64 | info | Stubs acceptable but clear TODO comments help future implementers. | No |

## Product Lens Answers

### Plan 62-01

**1. Privileges**: Store class (lib/store/index.js) opens DB with WAL mode — any code that can require() the module gets a Store instance with full read/write access to state.db. No role-based access control. Service/admin roles: none defined. Platform default grants: file system permissions on .planning/state.db. Intended? Yes per brief "local clone only". Asserted? No — no test verifies file permissions or access control.

**2. Ignored results**: openStore() returns Store instance — if db.exec(schema) throws, error propagates but no cleanup of partial schema. closeStore() ignores errors (db.close() can throw). runInTransaction: if fn throws, rollback runs but error is re-thrown — caller must catch. BusyTimeoutError thrown but no retry logic. State left: partial schema possible on open failure; transaction rolled back on error.

**3. State-changing reads**: None in Plan 01. All reads are SELECT via withReadTxn (not yet created). openStore() applies schema — this is a write (CREATE TABLE).

**4. Guard coverage**: Status validation via validateStatus() at application layer (Task 2). DB CHECK constraints (Task 3) are the true guard. No HTTP paths, encoding variants, or roles — this is a library, not a server. Roles: none.

**5. Secrets and residue**: No secrets in state.db per brief. Database file contains project state only. No step deletes residue — file persists.

**6. False passes**: openStore() on corrupted DB might succeed (WAL recovery) but schema_version missing — migrate() would re-run. BusyTimeoutError could be caught and swallowed, making write appear successful. runInTransaction returning fn value could mask partial write if fn returns before COMMIT (but better-sqlite3 commits on return).

**7. Proportion**: WAL mode + busy_timeout=5000ms + BEGIN IMMEDIATE — matches brief "WAL mode, immediate transactions". CHECK constraints on status — matches "allow-listed status enums". schema_version table — matches "migrations versioned". All proportionate.

### Plan 62-02

**1. Privileges**: Same Store instance from Plan 01. createMilestone/createPhase require db parameter — any caller with Store.db gets write access. No role separation. milestone_id FK in phases — any valid milestone_id works.

**2. Ignored results**: createMilestone returns lastInsertRowid — if INSERT fails (FK, UNIQUE, CHECK), error thrown. Caller must handle. getMilestone returns null on not found — caller must check. listMilestones returns [] on empty — safe. updateMilestone returns boolean (changes > 0) — if 0, no rows updated but no error. deleteMilestone same.

**3. State-changing reads**: None. All reads are SELECT.

**4. Guard coverage**: Application validation via validateStatus (Plan 01 Task 2). DB CHECK constraints (Plan 01 Task 3). FK constraint on milestone_id. UNIQUE on (milestone_id, number). No method/path/encoding variants.

**5. Secrets**: None.

**6. False passes**: updateMilestone with invalid status throws at application layer before DB — good. But if validateStatus bypassed, DB CHECK constraint catches. updateMilestone returning false on "not found" vs "no change" — indistinguishable.

**7. Proportion**: 10 CRUD functions for 2 entities — matches "milestones and phases are core hierarchy". risk_domains free text — slight over-reach but cheap.

### Plan 62-03

**1. Privileges**: CLI commands (bin/gsd-tools.js) — any user running CLI gets full store access via resolveStorePath(). No authentication. Worktree access via git common dir — any worktree in same clone accesses same DB. Intended per brief "shared by all worktrees".

**2. Ignored results**: state migrate prints applied versions — if migration fails mid-way, partial versions printed but error thrown. state render/checkpoint print TODO — always exit 0. No error handling for missing store in stubs.

**3. State-changing reads**: state migrate writes (runs migrations). state render/checkpoint are stubs (read-only for now).

**4. Guard coverage**: resolveStorePath validates git repo — falls back to cwd/.planning/state.db. No role checks. CLI has no auth.

**5. Secrets**: None.

**6. False passes**: state migrate on corrupted DB — might print "Applied migrations: v1" but schema_version missing v1. state render/checkpoint always succeed (stubs) — false confidence.

**7. Proportion**: CLI stubs for 3 commands — matches "command stubs for state migrate/render/checkpoint". Integration test exercises full stack — proportionate as final gate.