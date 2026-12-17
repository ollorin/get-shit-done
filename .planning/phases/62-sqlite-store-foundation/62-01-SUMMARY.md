# Plan 62-01 Summary: SQLite Store Foundation

## Overview
Successfully created the foundational SQLite store infrastructure for the GSD project state management system. This plan establishes the transactional foundation that all subsequent plans in Phase 62 will build on.

## Files Created

### Core Store Modules
1. **lib/store/errors.js** - Custom error classes
   - `StoreError` - Base error class with code and originalError
   - `StatusValidationError` - Thrown when status value not in allow-list
   - `TransactionError` - Wraps transaction callback failures
   - `BusyTimeoutError` - Subclass for SQLITE_BUSY errors (5000ms timeout)

2. **lib/store/status.js** - Status allow-lists and validation
   - `PHASE_STATUS` - Frozen array: ['pending', 'in_progress', 'completed', 'blocked', 'failed', 'gaps_found', 'human_needed']
   - `PLAN_STATUS` - Frozen array: ['pending', 'in_progress', 'completed', 'blocked', 'failed']
   - `MILESTONE_STATUS` - Frozen array: ['draft', 'active', 'completed', 'archived']
   - `validateStatus(fieldName, value)` - Throws StatusValidationError on invalid input; no synonym folding

3. **lib/store/schema.sql** - Complete DDL for all 9 tables + schema_version
   - `milestones` - id, name, version, status (CHECK), created_at, updated_at
   - `phases` - id, milestone_id (FK), number, name, goal, status (CHECK), risk_domains, rigour, created_at, updated_at
   - `plans` - id, phase_id (FK), number, name, objective, wave, status (CHECK), depends_on (JSON), created_at, updated_at
   - `decisions` - id, kind, source, question, answer, reversibility, phase_id (FK), created_at
   - `run_events` - id, event_type, phase_id, plan_id, data (JSON), created_at
   - `leases` - id, agent_id, role, phase_id, plan_id, acquired_at, expires_at, UNIQUE(phase_id, plan_id, role)
   - `worktrees` - id, path (UNIQUE), branch, phase_id, plan_id, owner, created_at
   - `checkpoints` - id, phase_id, plan_id, step, status, data (JSON), created_at, UNIQUE(phase_id, plan_id, step)
   - `waivers` - id, phase_id, step, reason, approver, created_at
   - `schema_version` - version (PK), applied_at

4. **lib/store/index.js** - Store class with connection management
   - `Store` class with db, runInTransaction, validateStatus, close()
   - `openStore(dbPath)` - Opens database with WAL mode, busy_timeout=5000, schema migration
   - `closeStore(db)` - Closes connection and removes from cache
   - Connection caching per path (singleton pattern)
   - Pragmas: journal_mode=WAL, synchronous=NORMAL, cache_size=-10000, temp_store=MEMORY, busy_timeout=5000
   - Schema versioning via user_version pragma + schema_version table

5. **lib/store/transaction.js** - BEGIN IMMEDIATE transaction helper
   - `runInTransaction(db, fn)` - Explicit BEGIN IMMEDIATE / COMMIT / ROLLBACk
   - Throws BusyTimeoutError on SQLITE_BUSY
   - Wraps other errors in TransactionError
   - Returns fn return value

### Test Files
- tests/store/errors.test.js (6 tests)
- tests/store/status.test.js (11 tests)
- tests/store/schema.test.js (15 tests)
- tests/store/index.test.js (7 tests)
- tests/store/transaction.test.js (6 tests)

## Verification Results

All 45 tests pass:
- Error classes: 6/6 ✓
- Status validation: 11/11 ✓
- Schema: 15/15 ✓
- Store class: 7/7 ✓
- Transactions: 6/6 ✓

Manual verification:
```
WAL: wal
Timeout: 5000
```

## Key Decisions Implemented

1. **better-sqlite3** - Used as it's already a dependency (used by knowledge system)
2. **Hard-coded status values** - Per PRD: "fixed in code", not configurable
3. **Store-allocated IDs** - INTEGER PRIMARY KEY AUTOINCREMENT for all entities
4. **BEGIN IMMEDIATE** - All write transactions acquire write lock immediately
5. **WAL mode** - With 5000ms busy timeout
6. **CHECK constraints** - On all status columns mirroring allow-lists
7. **schema_version table** - For versioned, additive-only migrations
8. **Connection caching** - Single connection per database path

## Commits

- feat(62-01): add custom error classes for store module
- feat(62-01): add status allow-lists and validation
- feat(62-01): add schema.sql with all 9 tables and constraints
- feat(62-01): add Store class with WAL mode and BEGIN IMMEDIATE transactions

## Next Steps

Plan 62-02 will build on this foundation to add:
- Entity CRUD operations (create, read, update, delete for all 9 entity types)
- Prepared statements for all queries
- Status transition validation
- More comprehensive concurrency tests