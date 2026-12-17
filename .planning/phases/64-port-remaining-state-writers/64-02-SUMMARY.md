# 64-02 Summary

`phase add|insert|remove|complete`, `roadmap update-plan-progress` and `milestone complete` change the store (phases/plans/milestones rows,
kv `view:ROADMAP.md`, STATE fields) in one transaction with a `state_write` event; only `renderViews` writes STATE.md and ROADMAP.md.
`atomicWriteFileSync(statePath|roadmapPath)` count in gsd-tools.js: 0 (plan base: 8). `stateReplaceField*` deleted.

Commits: a3a24f60 (T1), ebdaa8fb (T2), b4eb1820 (T3).

- `withStateWrite(..., views)`, `roadmapTemplate`/`setRoadmapTemplate`, `upsertPlans`, `runStore`/`migrateState` (refusals as values), `migrateOnInit`.
- New phase numbers read every `phases` row inside the write transaction (2 concurrent `phase add`: 4 and 5).
- `phase remove` renumbers phases, plans, run_events and decisions ids under `defer_foreign_keys`.
- `init execute-phase` adds `state_migrated` and, on a refusal, `state_migrate_error` (exit stays 0); new-project and new-milestone run `state migrate` before the roadmap commit.
- `roadmap record`: ALIAS_STATUS deleted; a one-word non-status result and an unknown JSON status are `usage_error` (exit 1, allowed list in the message).

Net lines vs plan base e0f0a0d8: get-shit-done/bin code only -79; bin including its tests -83; bin plus tests/ +177 (new real-SQLite tests, store-fixture helper).

Scope decision S-5 (A- ledger row skipped on the coordinator's instruction): ROADMAP.md stays the stored template text edited by the existing pure transforms; goal/criteria prose has no rows.

Deviations: `withStateWrite` renders even on a non-zero exit when rows changed (update-plan-progress table failure keeps its exit 1 and stays consistent); `phase add` with a roadmap that has no phase lines is no longer possible (the importer refuses it), so that test was deleted; test runners migrate hand-written fixtures through `tests/helpers/store-fixture.js` `migrateBeforeWriter`; per-row mutant captures skipped on the coordinator's instruction.

Full `npm test`: 3406 tests, 3406 pass, 0 fail.

## Self-Check: PASSED
