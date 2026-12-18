---
requirements-completed: [MILE-49, MILE-50, MILE-51, MILE-52, MILE-53]
---
# 67-01 Summary

Dump is the source of truth: schema v5 (rev/prev, removal statuses, random ids, local_kv, conflicts), import on every
openStore and outermost tx (hash-gated), conflicts kept and re-emitted, leases in local_kv, restore path deleted.
All code in state-store.js (415 lines; plan target 400, module ceiling 500). No new module, no new script in the repo.
ui_qa_ran: false # CLI store, no rendered files

## Deviations
- gsd-tools.js: state_items inserts (4 sites) pass `newId()` so list order survives random ids; `closeOpen` deleted (no caller left).
- Run events keep a worktree `path` in `worktree_add`/`worktree_remove` events (audit log, not the registry); the registry and leases are not dumped.
- Mutant `.deferred()` on the import tx survived (see captures/67-01-mutants.txt). `npm test` not run (executor instruction: affected files only).
- state-store.js over the 400-line plan target (415).

## Rewritten tests (state-migrate.test.js)
delete-the-store restore (now: next open imports, bytes equal); lease-closing restore (deleted, closeOpen gone, leases are local);
corrupt/torn restore (now refuses on open with file:line); rows-but-no-STATE-view refusal (now union merge);
write on deleted store (now imports first, no dump row lost); dupes migration test builds a v3 store from MIGRATIONS.slice(0, 3);
`dump()` helper ignores rev/prev and item ids (a re-import replaces those rows). store.test.js: user_version 5, dump bytes compared without rev.

## Self-Check: PASSED
node --test tests/store/*.test.js dispatch-lease.test.js phase-budget.test.js decisions.test.js: 206 pass, 0 fail.
