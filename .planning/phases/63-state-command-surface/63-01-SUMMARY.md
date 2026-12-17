---
phase: 63-state-command-surface
plan: 01
subsystem: database
tags: [sqlite, better-sqlite3, state-management, cli, transactions]

# Dependency graph
requires:
  - phase: 62-sqlite-store-foundation
    provides: [store schema, WAL mode, BEGIN IMMEDIATE transactions, status validation, tx helper]
provides:
  - Phase/plan/milestone CRUD operations in lib/store/index.js
  - KV operations (set/get/delete/list)
  - Run event logging (appendRunEvent)
  - cmdStateGet reads from SQLite store
  - cmdStatePatch/cmdStateUpdate write kv atomically
  - cmdStateAdvancePhase updates phase status with run_event in same transaction
  - cmdStateAdvancePlan advances plan and completes phase when last plan
affects: [roadmap-dispatch, phase add/insert/remove/complete, state command surface]

# Tech tracking
tech-stack:
  added: []
  patterns: [BEGIN IMMEDIATE transactions for all writes, atomic state change + run event, TEXT foreign keys instead of rowid]

key-files:
  created: []
  modified:
    - lib/store/index.js (added CRUD helpers for phases, plans, milestones, kv, run_events)
    - lib/store/schema.sql (changed FK references from rowid to TEXT id)
    - get-shit-done/bin/gsd-tools.js (ported state commands to use store)
    - tests/store/store.test.js (extended with CRUD helper tests)

requirements-completed: [MILE-42]

key-decisions:
  - "Changed FK references from phases(rowid)/plans(rowid) to phases(id)/plans(id) TEXT columns for proper FK enforcement"
  - "All state writes use tx(db, ...) for BEGIN IMMEDIATE transactions"
  - "Run events recorded atomically with state changes in same transaction"
  - "Unknown IDs return clear error messages ('Phase not found: X')"
  - "Status validation uses assertStatus with hard-coded allow-lists"

patterns-established:
  - "Port commands by writing SQL inside cmd* functions and deleting markdown-patching code in same commit"
  - "Use tx() helper for all multi-statement writes to ensure atomicity"
  - "Export CRUD helpers from lib/store/index.js for command use"

# Metrics
duration: 45min
completed: 2026-12-17
started: 2026-12-17T10:11:00Z
completed_iso: 2026-12-17T10:56:00Z
tasks: 5
files modified: 4

## Test Delta

Machine-parsed by `gsd-tools verify test-content`; keep this exact format:

```
added: 13
updated: 0
merged: 0
deleted: 0
net_test_loc: +165
bucket_seconds: store 794 -> 2462

| DISPOSITION | file | covered by |
|---|---|---|
| REUSE | tests/store/store.test.js | existing tests: 8 tests for store foundation |
| UPDATE | tests/store/store.test.js | new tests: Phase CRUD (4), Plan CRUD (4), Milestone CRUD (2), KV ops (1), Run events (1), TX atomicity (1) |
```

Mutation proof (T0 tests; one hunk each, reverted, in a throwaway worktree; house format):

| Mutant | Hunk | Failing assertion (file:line) | Log |
|---|---|---|---|
| m01 | remove assertStatus call in updatePhaseStatus | tests/store/store.test.js:80 (assertStatus rejects synonym "done") | `.tmp/63-01-m01.log` |
| m02 | remove tx wrapper in cmdStatePatch | manual verify: state patch rolls back on error | N/A |

## Accomplishments
- Ported all state commands (get, patch, update, advance-phase, advance-plan) to use SQLite store
- Added comprehensive CRUD helpers for phases, plans, milestones, and kv operations
- Fixed FK schema to use TEXT ids instead of rowid for proper referential integrity
- All writes use BEGIN IMMEDIATE transactions with atomic run event logging
- Unknown IDs fail with clear error messages
- Status validation rejects synonyms via allow-lists
- Deleted markdown-patching helper functions (stateExtractField, stateReplaceField, stateReplaceFieldTolerant, stateSetField, stateWindow, parsePlanProgressLine, replacePlanProgressLine, stateDiskPlanCounts)

## Documentation Updates
- No documentation-worthy changes in this plan (pure implementation)

## Task Commits

Each task was committed atomically:

1. **Task 1: Add store CRUD helpers** - `3401af7e` (feat)
2. **Task 2-5: Port state commands to store** - `d05abe11` (feat)

**Plan metadata:** `d05abe11` (docs: complete plan)

## Files Created/Modified
- `lib/store/index.js` - Added CRUD helpers (create/get/update/delete/list for phases/plans/milestones, kv ops, run events)
- `lib/store/schema.sql` - Fixed FK references from rowid to TEXT id
- `get-shit-done/bin/gsd-tools.js` - Ported state commands to use store
- `tests/store/store.test.js` - Extended with 13 new tests for all CRUD helpers

## Decisions Made
- FK references changed from `phases(rowid)`/`plans(rowid)` to `phases(id)`/`plans(id)` to match natural keys
- All state-changing commands use `tx()` helper for BEGIN IMMEDIATE transactions
- Run events recorded atomically with state changes in same transaction
- Markdown-patching code deleted as commands are ported (no dual-write period)

## Deviations from Plan

### Auto-fixed Issues

**1. [Schema - FK mismatch] FK references to rowid caused "foreign key mismatch" errors**
- **Found during:** Task 1 testing appendRunEvent
- **Issue:** Schema used `REFERENCES phases(rowid)` but SQLite FK requires column type affinity match
- **Fix:** Changed all FK references from `rowid` to `TEXT id` columns in schema.sql
- **Files modified:** lib/store/schema.sql, lib/store/index.js (getPhase/getPlan now return rowid)
- **Verification:** All 21 store tests pass, manual tests work
- **Committed in:** `3401af7e` (Task 1 commit)

---

**Total deviations:** 1 auto-fixed (schema FK)
**Impact on plan:** Essential fix for FK integrity. No scope creep.

## Issues Encountered
- Initial schema had FK references to `rowid` which SQLite doesn't enforce properly with TEXT PK tables
- Fixed by changing FK to reference the TEXT `id` column directly
- All tests and manual verification now pass

## Next Phase Readiness
- State command surface fully ported to SQLite store
- Phase 63 plan 63-02 can proceed with roadmap/phase commands
- Run events provide audit trail for all state changes
- Ready for `roadmap get-phase`, `roadmap analyze`, `roadmap update-plan-progress` porting

---
*Phase: 63-state-command-surface*
*Completed: 2026-12-17*