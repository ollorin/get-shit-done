---
requirements-completed: [MILE-50, MILE-52]
---
# 67-03 Summary

Removal is a status, renumbering is a content shift, ids are clone-unique (gsd-tools.js net +30 lines).
ui_qa_ran: false # CLI writers, no rendered files

- resolve-blocker, migrateState and phase remove set `status = 'removed'`; no DELETE or key rewrite of a dumped table remains in product code (guard test store.test.js, red proof run).
- phase remove: later phases' content shifts down onto the lower keys, highest key removed; events and decisions keep their phase id. phase add/insert revive a removed key.
- state_items use `newId()`; milestones use `milestoneId(version)` (first 12 hex of sha1). Readers select live rows by `LIVE_PHASE`/`LIVE_PLAN`/`status = 'open'`.
- Extra scope (coordinator): worktrees.js run events (`worktree_add`/`worktree_remove`/`worktree_reaped`) no longer carry the machine `path` (the command output still does); sync.test.js asserts run_events.jsonl holds neither `dir` nor its realpath.

## Deviations
- Task 2 mutants run by hand in place (no throwaway worktree, no capture file), `npm test` not run (executor instruction). Red: revive branch off (roadmap-cli), milestone id omitted (state-migrate), resolve-blocker DELETE restored (state-cli), guard red proof (store.test.js). SURVIVED: dropping the `WHERE kv.value IS NOT excluded.value` guard in putKv; an identical write leaves rev and bytes unchanged, so the identical re-import test cannot see it (rev derivation not traced: unverified).
- Existing tests rewritten to the new contract: roadmap-cli remove tests.
- `.planning/state/*` dump files changed by test runs in this worktree were not committed.

## Self-Check: PASSED
tests/store/{roadmap-cli,state-cli,state-migrate,store,sync,events-cli}, plan-worktree, dispatch-lease, decisions, gsd-tools.test.js: 0 fail (the 10,000-row sync timing test failed once under parallel load, passed alone).
