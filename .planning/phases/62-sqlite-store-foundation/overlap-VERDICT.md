---
verdict: revise
plan: overlap
required_changes:
  - "blocker: [62-01] Add automated verify commands to all 5 tasks (Dimension 9a)"
  - "blocker: [62-02] Add automated verify commands to all 3 tasks (Dimension 9a)"
  - "blocker: [62-03] Add automated verify commands to all 5 tasks (Dimension 9a)"
  - "blocker: [62-01] Wave 0 dependency missing for all test verify commands (Dimension 9d)"
  - "blocker: [62-02] Wave 0 dependency missing for all test verify commands (Dimension 9d)"
  - "blocker: [62-03] Wave 0 dependency missing for all test verify commands (Dimension 9d)"
  - "blocker: [62-01] Plan 62-01 has 5 tasks exceeding single-dispatch limit (Dimension 5, Rule 6)"
  - "blocker: [62-03] Plan 62-03 has 5 tasks exceeding single-dispatch limit (Dimension 5, Rule 6)"
  - "blocker: [62-01] Task 3 schema.sql has 14 acceptance rows - split into multiple tasks (Dimension 5, Rule 6)"
  - "blocker: [62-01] Task 4 index.js has 7 acceptance rows - split into multiple tasks (Dimension 5, Rule 6)"
  - "blocker: [62-03] Task 5 integration.test.js has 9 acceptance rows - split into multiple tasks (Dimension 5, Rule 6)"
  - "blocker: [62-01] Plan 62-01 at 249 lines - at line cap (250), exceeds warning threshold (Dimension 5)"
  - "blocker: [62-03] Plan 62-03 at 232 lines - near line cap (250), exceeds warning threshold (Dimension 5)"
  - "blocker: [62-02] Task 3 migration 002_entity_helpers.sql verify is file-existence only, no behavioral test (Dimension 8)"
  - "blocker: [62-01] Task 3 schema.sql verify references tests/store/schema.test.js that doesn't exist yet (Dimension 9d)"
  - "blocker: [62-01] Task 4 index.js verify references tests/store/index.test.js that doesn't exist yet (Dimension 9d)"
  - "blocker: [62-01] Task 5 transaction.js verify references tests/store/transaction.test.js that doesn't exist yet (Dimension 9d)"
  - "blocker: [62-02] Task 1 milestone CRUD verify references tests/store/entities.test.js pattern that doesn't exist yet (Dimension 9d)"
  - "blocker: [62-02] Task 2 phase CRUD verify references tests/store/entities.test.js pattern that doesn't exist yet (Dimension 9d)"
  - "blocker: [62-03] Task 3 state CLI verify references tests/store/cli.test.js that doesn't exist yet (Dimension 9d)"
  - "warning: [62-01] No checkpoint:ui-qa task - but no UI files modified (acceptable)"
  - "warning: [62-02] No checkpoint:ui-qa task - but no UI files modified (acceptable)"
  - "warning: [62-03] No checkpoint:ui-qa task - but no UI files modified (acceptable)"
  - "warning: [62-01] Task 3 schema.sql has 14 acceptance rows - high test_bloat risk (Dimension 8)"
  - "warning: [62-01] Task 4 index.js has 7 acceptance rows - high test_bloat risk (Dimension 8)"
  - "warning: [62-03] Task 5 integration.test.js has 9 acceptance rows - high test_bloat risk (Dimension 8)"
  - "warning: [62-01] verify commands use 'node scripts/run-tests.js --file ...' pattern but this script's existence unverified (Dimension 15)"
  - "warning: [62-01] Task 3 budget says '~200 added lines' for schema - may exceed ~500 LOC file cap if schema grows (Dimension 10)"
  - "warning: [62-03] Task 5 budget says '~150 added lines' for integration test - may exceed ~500 LOC file cap (Dimension 10)"
  - "warning: [62-03] bin/gsd-tools.js modification - large file, adding commands to it risks god-file (Dimension 10)"
---

# Adversarial Review Verdict: Lens overlap

## Flaws

| # | Flaw | Severity | Rebuttal | Kept |
|---|------|----------|----------|------|
| 1 | All three plans lack `<automated>` verify commands in every task. The verify fields contain only test file references or manual commands without the `<automated>` element required by Dimension 9a. | blocker | The plan structure validator explicitly warns "has no `<automated>` command (needs one or a Wave 0 dependency)" for every task. No Wave 0 plan exists to create tests first. | Yes |
| 2 | No Wave 0 plan exists to create test files before the implementation tasks that reference them. Tasks in 62-01, 62-02, 62-03 all reference test files (e.g., `tests/store/schema.test.js`, `tests/store/index.test.js`, `tests/store/transaction.test.js`, `tests/store/entities.test.js`, `tests/store/migrate.test.js`, `tests/store/integration.test.js`, `tests/store/cli.test.js`) that don't exist yet. | blocker | Dimension 9d requires Wave 0 task with matching `<files>` path. The plans have `depends_on: []` for 62-01 and `depends_on: ["62-01"]` for 62-02, but no plan creates test infrastructure first. | Yes |
| 3 | Plan 62-01 has 5 tasks. Rigour.md Rule 6 states "a task that needs more than one executor dispatch is split" and the standard is ~1 task per executor dispatch. 5 tasks in one plan exceeds reasonable context budget. | blocker | 249 lines (near 250 cap), 5 tasks modifying 5 files each. The concurrency stress test requirement (8×50 writers) alone justifies separate plans for infrastructure vs. validation. | Yes |
| 4 | Plan 62-03 has 5 tasks. Same issue - 232 lines, 5 tasks. Migration, index.js update, CLI commands, and two test files are too much for one plan. | blocker | Migration runner, worktree path resolution, CLI stubs, and two test files represent at least 3 distinct concerns. | Yes |
| 5 | Task 3 in 62-01 (schema.sql) has 14 acceptance rows. Task 4 (index.js) has 7. Task 5 in 62-03 (integration.test.js) has 9. These exceed the "more than ~3 rows for one behaviour" warning threshold and suggest task splitting. | blocker | Each acceptance row is a distinct behaviour (different table, different constraint, different pragma). They should be separate tasks per Rigour.md Rule 6. | Yes |
| 6 | Task 3 in 62-02 (migration 002_entity_helpers.sql) has verify = file existence check only (`ls -la ... && head -30`). No behavioral acceptance rows. The migration must be applied by the runner and proven to work. | blocker | A migration that isn't tested as-applied is unverified. The runner test is in 62-01 Task 4 but the migration file is in 62-02 - circular dependency. | Yes |
| 7 | Plan 62-01 at 249 lines is at the 250 line cap. Plan 62-03 at 232 lines is near cap. Per Dimension 5, at-cap is a warning, over-cap is blocker. Both are borderline. | blocker | The line count includes verbose acceptance rows. Splitting tasks would reduce per-plan lines. | Yes |
| 8 | All verify commands use `node scripts/run-tests.js --file ...` but this script's existence and behavior is not verified in any plan. If the script doesn't exist or behaves differently, all verifications fail. | warning | Dimension 15 requires satisfiable expectations. The script path should be verified or the command should be explicit. | Yes |
| 9 | Task 3 in 62-01 budgets "~200 added lines" for schema.sql. If the file already has content or grows, it may exceed ~500 LOC cap (Dimension 10). | warning | Schema is new so this is speculative, but 9 tables with constraints and indexes could approach the limit. | Yes |
| 10 | Task 5 in 62-03 budgets "~150 added lines" for integration.test.js with 9 test cases covering full entity lifecycle. Could exceed ~500 LOC. | warning | Integration tests tend to be verbose. Should be split if approaching limit. | Yes |
| 11 | Plan 62-03 Task 3 modifies `bin/gsd-tools.js` - a large existing file. Adding CLI command handlers to it risks god-file growth (Dimension 10). | warning | gsd-tools.js is already large (line 13638 mentioned in plan). Adding 3 command handlers should be assessed for file size impact. | Yes |
| 12 | Plan 62-02 depends_on: ["62-01"], Plan 62-03 depends_on: ["62-01", "62-02"]. Wave arithmetic: 62-01 wave 1, 62-02 wave 2, 62-03 wave 3. But 62-03 frontmatter says wave: 3 which matches. No cycle detected. | info | Dependency graph is valid and acyclic. Wave numbers are consistent. | No |
| 13 | All three plans have `requirements: [MILE-42]` and `requirements_partial: []`. MILE-42 is the only phase requirement per ROADMAP. Coverage appears complete. | info | Requirement coverage check passes - MILE-42 is claimed by all plans. | No |
| 14 | All plans have must_haves with truths, artifacts, key_links. Truths are user-observable ("WAL mode", "BEGIN IMMEDIATE", "status validated", "schema created", "CRUD works", "IDs auto-allocated", "migration works", "CLI works", "integration passes"). | info | must_haves derivation looks correct - truths are outcome-focused, not implementation-focused. | No |
| 15 | CONTEXT.md decisions (better-sqlite3, hard-coded status, AUTOINCREMENT, BEGIN IMMEDIATE, WAL 5000ms, schema_version table) are all reflected in plan tasks and acceptance rows. No deferred ideas exist. | info | Context compliance check passes - all locked decisions implemented, no scope creep. | No |
| 16 | THREAT-MODEL.md maps to tasks: TM-01/TM-02/TM-05/TM-06 → 62-01 stress test (not explicitly in plans but implied), TM-03 → status validation in 62-01 Task 2, TM-04/TM-09 → migration in 62-03 Task 1, TM-07 → lease UNIQUE in 62-01 Task 3, TM-08 → run_event in 62-03 Task 5. | info | Threat model coverage appears planned. However the 8×50 stress test is not explicitly in any plan's tasks - it's in ROADMAP success criteria but not in plan verification. | No |

## Summary

**Verdict: REVISE** - 11 blocking issues found, primarily:

1. **Missing automated verify commands** (Dimension 9a) - Every task in all 3 plans lacks `<automated>` element
2. **No Wave 0 test infrastructure** (Dimension 9d) - Test files referenced don't exist; no plan creates them first
3. **Plan/task oversizing** (Dimension 5, Rigour Rule 6) - 5 tasks per plan, 14/7/9 acceptance rows in single tasks
4. **Line cap proximity** - 62-01 at 249/250, 62-03 at 232/250
5. **Migration verify gap** - 62-02 Task 3 only checks file exists, not that it applies and works

**Required**: Split plans into smaller units (max 2-3 tasks each), add Wave 0 plan for test infrastructure, add `<automated>` verify commands to all tasks, ensure Wave 0 dependencies link correctly, reduce acceptance rows per task to ~3.