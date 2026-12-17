# Phase 62: SQLite Store Foundation - Context

**Gathered:** 2026-12-17
**Source:** Autonomous (auto mode)
**Status:** Ready for planning

<domain>
## Phase Boundary
A transactional SQLite store with WAL mode, immediate transactions, store-allocated IDs, and allow-listed status enums exists and passes concurrency stress tests.
</domain>

<decisions>
## Implementation Decisions

### SQLite Driver Selection
- **Decision:** Use `better-sqlite3` package
- **Rationale:** Already a dependency in the project, used by knowledge system, provides synchronous API with prepared statements
- **Alternatives Rejected:** `node:sqlite` (native, less mature ecosystem)
- **Confidence:** 0.95

### Status Allow-List Implementation
- **Decision:** Hard-code status values in store module
- **Rationale:** PRD specifies "fixed in code", prevents runtime configuration errors, makes validation explicit
- **Alternatives Rejected:** Config-driven (allows runtime mutation, harder to validate)
- **Confidence:** 0.90

### ID Allocation Strategy
- **Decision:** Store-allocated IDs using AUTOINCREMENT with transaction isolation
- **Rationale:** SQLite's AUTOINCREMENT guarantees uniqueness within transactions, prevents race conditions
- **Alternatives Rejected:** UUID (larger storage, no ordering), application-level counters (race-prone)
- **Confidence:** 0.95

### Transaction Isolation Level
- **Decision:** BEGIN IMMEDIATE for all write transactions
- **Rationale:** Acquires write lock immediately, prevents deadlocks, ensures serializable writes
- **Alternatives Rejected:** DEFERRED (can deadlock), EXCLUSIVE (blocks readers unnecessarily)
- **Confidence:** 0.90

### WAL Mode Configuration
- **Decision:** Enable WAL mode with 5000ms busy timeout
- **Rationale:** WAL allows concurrent readers with one writer, busy timeout handles contention gracefully
- **Alternatives Rejected:** Journal mode DELETE (blocks readers), shorter timeout (fails under load)
- **Confidence:** 0.95

### Schema Versioning
- **Decision:** Versioned migrations with `schema_version` table
- **Rationale:** Tracks applied migrations, enables incremental upgrades, supports rollback
- **Alternatives Rejected:** Single schema file (no upgrade path)
- **Confidence:** 0.90

### Table Structure
- **Decision:** Separate tables for milestones, phases, plans, decisions, run-events, leases, worktrees, checkpoints, waivers
- **Rationale:** Normalized schema, clear ownership, efficient queries
- **Alternatives Rejected:** Single JSON blob table (poor query performance)
- **Confidence:** 0.95

### Status Enum Validation
- **Decision:** CHECK constraints + application-level validation with clear error messages
- **Rationale:** Database-level enforcement + helpful errors, rejects synonyms like "done", "ok"
- **Alternatives Rejected:** Application-only validation (can be bypassed)
- **Confidence:** 0.90

### Claude's Discretion

### Concurrency Test Parameters
- **Question:** How many parallel writers and updates per writer for stress test?
- **Default:** 8 parallel writers × 50 updates each (from success criteria)
- **Reversibility:** cheap
- **A-Row:** A-62-01

### Busy Timeout Duration
- **Question:** What busy timeout prevents failures under contention?
- **Default:** 5000ms (from stack profile)
- **Reversibility:** cheap
- **A-Row:** A-62-02

### Migration File Naming
- **Question:** How to name migration files?
- **Default:** `{version}_{description}.sql` (e.g., `001_initial_schema.sql`)
- **Reversibility:** cheap
- **A-Row:** A-62-03

</decisions>

<specifics>
## Specific Ideas

### Schema Tables
1. **milestones** - id, name, version, status, created_at, updated_at
2. **phases** - id, milestone_id, number, name, goal, status, risk_domains, rigour, created_at, updated_at
3. **plans** - id, phase_id, number, name, objective, wave, status, depends_on, files_modified, created_at, updated_at
4. **decisions** - id, kind, source, question, answer, reversibility, phase_id, created_at
5. **run_events** - id, event_type, phase_id, plan_id, data, created_at
6. **leases** - id, agent_id, role, phase_id, plan_id, acquired_at, expires_at
7. **worktrees** - id, path, branch, phase_id, plan_id, owner, created_at
8. **checkpoints** - id, phase_id, plan_id, step, status, data, created_at
9. **waivers** - id, phase_id, step, reason, approver, created_at

### Status Enums
- **Phase Status:** pending, in_progress, completed, blocked, failed, gaps_found, human_needed
- **Plan Status:** pending, in_progress, completed, blocked, failed
- **Milestone Status:** draft, active, completed, archived

### ID Allocation
- Use `INTEGER PRIMARY KEY AUTOINCREMENT` for all entity IDs
- Allocation happens within BEGIN IMMEDIATE transaction
- No application-level ID generation

### Concurrency Pattern
```javascript
const db = new Database(path);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

const insert = db.prepare('INSERT INTO phases (...) VALUES (...)');
const txn = db.transaction((data) => {
  const result = insert.run(data);
  return result.lastInsertRowid;
});
```

</specifics>

<deferred>
## Deferred Ideas
None: all gray areas resolved autonomously
</deferred>

---
*Phase: 62-sqlite-store-foundation*
*Context gathered: 2026-12-17*
*KB answers: 9 | Claude's Discretion: 3 | Escalated: 0*
