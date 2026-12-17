---
phase: 66-store-backup-in-git
verified: 2026-12-17T23:59:00Z
status: gaps_found
ui_qa_ran: false  # no UI files (CLI/store tooling only)
open_critical_high: 0
gaps:
  - truth: "state migrate imports STATE.md/ROADMAP.md idempotently (63 crit 1) and a migrate from the dump fully restores the project (66 crit 2)"
    status: failed
    failure_type: regression
    reason: "On an empty store, restoreFromDump restores whatever the dump holds and returns without running the markdown import. A dispatch-only dump (unmigrated project, `dispatch begin` ran, store then lost) makes `state migrate` exit 0 with migrated:true, restored:true and no view:STATE.md; `state get` then fails 'store has no project state'. `project upgrade` (adoptState) reports success with only DECISIONS.md rendered and STATE.md not adopted. A second migrate imports correctly, so it self-heals, but the first run reports a success it did not deliver."
    artifacts:
      - path: "get-shit-done/bin/gsd-tools.js"
        issue: "restoreFromDump (around line 3112-3128): the empty-store arm returns { out: { migrated, restored } } even when the dump's kv has no view:STATE.md; migrateState (line 3012-3014) then returns early."
    missing:
      - "In the empty-store arm, after restoreDump, answer { proceed: true } when stateTemplate(db) is null (the dump held no project view) so the markdown import runs on top; add a state-migrate.test.js row: unmigrated fixture + dispatch begin, delete store, one migrate -> view:STATE.md present and the lease row restored."
---

# Phase 66: Store backup in git Verification Report

**Phase Goal:** The whole store is backed up in git: a sorted text dump that merges and fully restores the store, plus a consistent binary snapshot.
**Verified:** 2026-12-17T23:59:00Z
**Status:** gaps_found (one MEDIUM regression, self-healing on rerun; no CRITICAL/HIGH)
**Re-verification:** No

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Every store write writes `.planning/state/<table>.jsonl`, sorted by key, inside the same transaction; identical stores give identical bytes | VERIFIED | `state-store.js` `tx` calls `writeDump` only for the outermost transaction before commit; `dumpText` orders by PK columns (rowid fallback), `SELECT *` keeps column order. All store writers go through `store.tx`: `withStateWrite`, `cmdWorktree`, dispatch, waivers/verdicts/checkpoints (gsd-tools.js 1766, 7587, 7661, 9302-9405, 11878-11909), decisions.js 268, execution-log.js 46. Tests: store.test.js "byte-identical whatever the insertion order", "failing write rolls the store write back". Schema has no BLOB/REAL columns, so the JSON round trip is lossless. |
| 2 | `state migrate` with no store restores every table from the dump; DECISIONS.jsonl writer removed, legacy imported once and deleted | FAILED (regression, see gap) | Happy path verified: state-migrate.test.js "delete the store ... byte for byte" (leases, waiver, run event, worktree), FK-torn/corrupt refuse with every table empty; `decisions.js writeView` no longer writes DECISIONS.jsonl; `migrateState` removes it after a successful import. Fails for a dispatch-only dump (probe below). |
| 3 | `VACUUM INTO` snapshot at phase/milestone complete and `state snapshot`; `.gitattributes` binary; restore prefers the dump | VERIFIED | `state-store.js snapshot` (VACUUM INTO tmp, rename); `withSnapshot` after commit for `phase complete`/`milestone complete` (SNAPSHOT_AFTER), failure is exit 1 SNAPSHOT_FAILED; `state snapshot` subcommand in main. `GIT_FILES` writes `gsd-state.db binary` (owner decision: no merge=ours; conflict resolved by `state snapshot`, execute-roadmap.md). No code reads the snapshot. |
| 4 | project upgrade and new-project put dump and snapshot under git; npm test green; small | VERIFIED | `project-upgrade.js applyProject` adds `STATE_BACKUP_PATHS` and DECISIONS.jsonl; `cmdCommit` stages backup paths whenever a view is named (new-project's roadmap commit names STATE.md). `.planning/.gitignore` negates `gsd-state.db` and `state/`. Full suite logs `.tmp/66-01-full.log` 3431/0 fail, `.tmp/66-02-full.log` 3438/0 fail (newer than last code commit 6ab6699c). Net product +136 lines, no new module. |

### Probe (regression)

`.tmp/66-probe/probe.js`: unmigrated fixture, `dispatch begin` (exit 0, dump kv.jsonl/run_events.jsonl non-empty, no STATE view), store files deleted, `state migrate` -> exit 0 `{"migrated":true,"restored":true,"counts":{"phases":0,...}}`, view:STATE.md absent, `state get` exit 1 "store has no project state". Second migrate imports (phases 1). `probe2.js`: `adoptState` on the same setup -> `{"rendered":[".planning/DECISIONS.md"]}`, STATE.md left as the hand-written file.

### Targeted tests re-run

`node --test tests/store/store.test.js tests/store/state-migrate.test.js tests/store/state-cli.test.js get-shit-done/bin/decisions.test.js get-shit-done/bin/project-upgrade.test.js tests/execute-roadmap-wiring.test.js`: 152 tests, 152 pass, 0 fail (`.tmp/66-verify-store.log`).

### Hard constraints

Store stays in `state-store.js`; new exports (`tableNames`, `dumpText`, `restoreDump`, `snapshot`, `STATE_BACKUP_PATHS`) each have 2+ callers or are the store's own surface; no classes or error hierarchies; CLI output shapes unchanged (`snapshot` is an added field on phase/milestone complete). Holds.

## Findings (final review)

- F-66-1 MEDIUM `get-shit-done/bin/gsd-tools.js` restoreFromDump empty-store arm: restore-only success on a dump without a project view (the gap above). Fix: proceed to the markdown import when `stateTemplate(db)` is null after restore.
- F-66-2 LOW `get-shit-done/bin/state-store.js` `tx`/`restoreDump`: foreign keys are deferred during restore, so a torn dump fails at COMMIT, after `writeDump` has already rewritten the dump files (open leases closed, worktree owners cleared) while the store rolls back. Fix: run `PRAGMA foreign_key_check` at the end of `restoreDump` and throw `DUMP_TORN`, so the refusal precedes the dump write.
- F-66-3 LOW `get-shit-done/bin/state-store.js` `GIT_FILES`/`writeDump`: a crash leaves `.planning/state/<table>.jsonl.<pid>.tmp`, which `!state/` un-ignores and `cmdCommit` would stage with the backup paths. Fix: add `state/*.tmp` to the `.gitignore` lines.

Form notes (not gaps): both SUMMARYs state red-first was not observed per row; product net lines +136 vs planned +90.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| get-shit-done/bin/gsd-tools.js | restoreFromDump | success reported without the import | Warning | first migrate after store loss can leave project unmigrated |

No logical-cohesion finding: backup code sits in the store module, which owns persistence.

### Gaps Summary

One regression: a dump that is not a project backup (written by `dispatch begin` before any migrate) short-circuits `state migrate` and `project upgrade` into a reported success with no project state. Recovery is a rerun, nothing is lost, but the storage rule "idempotent, recoverable" requires one migrate to deliver what it reports. One-line fix plus one test row. Two LOW hygiene findings listed with fixes.

---

_Verified: 2026-12-17T23:59:00Z_
_Verifier: Claude (gsd-verifier)_
