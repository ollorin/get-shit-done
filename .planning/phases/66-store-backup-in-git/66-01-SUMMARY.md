# 66-01 Summary

Commits: 413724d3 (dump in every outermost `tx`), e48949e8 (migrate restores; DECISIONS.jsonl writer removed), de23f2f6 (project upgrade commits the dump).

Result: `npm test` 3431 tests, 3431 pass, 0 fail, 0 skipped (`.tmp/66-01-full.log`).

Net product lines (js/mjs, tests and docs excluded): +114 / -26 = +88 (plan budget +55; over by the gate-driven fixes below).

## Deviations
- Rows-but-no-view refusal fires only when the dump's kv.jsonl holds `view:STATE.md`; an unmigrated project's `dispatch begin` writes a dump and rows, and refusing there broke `state migrate` (found by dispatch-lease.test.js).
- A dump counts as present only when a file is non-empty (`state update` on an unmigrated project writes an all-empty dump); the legacy DECISIONS.jsonl is skipped only when `decisions.jsonl` is non-empty.
- Fixed a dump write failing inside `tx`: gsd-tools.test.js atomicWriteFileSync case pre-creates `.planning/state` (the dump mkdir now fails first, loud and correct).
- A refused upgrade commit leaves an empty `.planning/state` directory (restorePaths removes files only); asserted as empty.
- Scope note S-1 stands: the fork's own DECISIONS.jsonl is untouched.

## Tests edited
tests/store/store.test.js, state-cli.test.js, state-migrate.test.js, get-shit-done/bin/decisions.test.js, project-upgrade.test.js, gsd-tools.test.js. Red-before was not separately observed for each row; the plan's red-first note is not met.

## Self-Check: PASSED
