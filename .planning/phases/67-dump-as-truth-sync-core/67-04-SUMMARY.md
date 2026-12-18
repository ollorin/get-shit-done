---
requirements-completed: [MILE-50, MILE-51, MILE-52]
---
# 67-04 Summary

`gsd-tools state conflicts` / `state resolve <table> <key> <rev>` (state-store.js `listConflicts`, `resolveConflict`; gsd-tools.js `cmdStateConflicts`, `cmdStateResolve`, `revAuthor`), resilience.md "Lost store" rewritten, 15 two- and three-clone tests against a bare remote (tests/store/merge.test.js, wired in package.json).
ui_qa_ran: false # CLI, no rendered files

## Deviations
- state-store.js is 440 lines (plan target 400, already 415 after 67-01; ceiling 500). Product net about +66 lines (budget +60).
- resolve sets `rev` (new id) and `prev` (every head and its ancestors, the store row's rev included) explicitly: choosing the store row's own version changes no column, so the update trigger would not mint a rev.
- Converge tests use `phase verdict` on phases 1 and 3, not `plan complete` (the fixture has no plan rows). Conflict tests set phase status in-process: every CLI status writer also writes kv view or verdict rows, which would add unrelated kv conflicts.
- Mutants run through a scratch script in .tmp (not committed), results in captures/67-04-mutants.txt. Survivor: "conflicts check outside the tx" (resolveConflict re-reads the conflicts itself; no seam for the window). Not run: rowid event id, silent winner.

## Extra scope
- sync.test.js 10,000-row timing: fastest of 9 opens under 20 ms (was median of 5); the 20 ms product bound is unchanged. Hash-check cost is what it measures; scheduler noise is what the min drops.
- putKv `WHERE kv.value IS NOT excluded.value` guard survivor: equivalent. The `kv_rev_upd` trigger fires only when a column differs (state-store.js migrateV5, `WHEN NEW.rev IS OLD.rev AND (changed)`), so an identical write mints no rev with or without the guard (kvPut at gsd-tools.js has no guard). New sync.test.js test pins this (identical write: rev and dump bytes equal; a changed value: rev differs). The guard only saves a write.

## Self-Check: PASSED
`npm test` from the worktree root: 3492 pass, 0 fail (.tmp/67-04-full.log). merge.test.js 15/15, sync.test.js 17/17. `.planning/state/*` churn not committed.
