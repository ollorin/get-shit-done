---
phase: 66-store-backup-in-git
verified: 2026-12-17T23:59:00Z
re_verified: 2026-12-18T00:10:00Z
status: gaps_found
ui_qa_ran: false  # no UI files (CLI/store tooling only)
open_critical_high: 1
final_review: 2026-12-18T00:40:00Z  # 66-REVIEW.md pass 1
gaps:
  - truth: "The dump in git works with the documented parallel-lane flow (dump files merge; conflicts resolved by state render)"
    status: failed
    failure_type: broken_chain
    reason: "F-66-4 HIGH: every store write dirties .planning/state in the run-branch checkout, so execute-roadmap lane merge (git merge --no-ff wt/{N}) aborts with local changes would be overwritten, and git-status-clean fails at milestone end"
    artifacts:
      - path: "get-shit-done/workflows/execute-roadmap.md"
        issue: "no commit of views and dump before the lane merge or the milestone checks"
    missing:
      - "commit views and dump (gsd-tools commit --files .planning/STATE.md) before each lane merge and before milestone checks; wiring test pins it"
re_verification:
  previous_status: gaps_found
  gaps_closed:
    - "state migrate imports STATE.md/ROADMAP.md idempotently and a migrate from the dump fully restores the project (F-66-1, dispatch-only dump)"
  gaps_remaining: []
  regressions: []
---

# Phase 66: Store backup in git Verification Report

**Phase Goal:** The whole store is backed up in git: a sorted text dump that merges and fully restores the store, plus a consistent binary snapshot.
**Verified:** 2026-12-17T23:59:00Z; re-verified 2026-12-18T00:10:00Z after fix commit 157fc841 (66-03)
**Status:** gaps_found (final review pass 1: F-66-4 HIGH open, see 66-REVIEW.md)
**Re-verification:** Yes, after gap closure (only F-66-1..3 and the 66-03 diff checked)

## Re-verification (66-03)

| Finding | Status | Evidence |
|---------|--------|----------|
| F-66-1 MEDIUM restore-only success on a dump without a project view | CLOSED | `gsd-tools.js:3125` the empty-store arm returns `{ proceed: true }` when `stateTemplate(db) === null` after restore; `migrateState` (`gsd-tools.js:3011-3014`) then runs the markdown import in its own tx on top of the committed restore. A failing import leaves a non-empty store without view; the rerun takes the non-empty arm (`gsd-tools.js:3115-3120`, dump holds no view) and proceeds, so it stays recoverable. Probe `.tmp/66-probe/probe.js`: first migrate exit 0, counts phases 1, fields 3, events 1 (restored run event kept), view present, `state get` exit 0. `probe2.js`: `adoptState` renders STATE.md, ROADMAP.md, DECISIONS.md. Test row `state-migrate.test.js` "a dispatch-only dump (no STATE view) restores, then the markdown import still runs" (asserts phases 3 and view:STATE.md; it does not assert the lease row, the probe's events count covers restore of dispatch rows). |
| F-66-2 LOW torn dump rewrites the dump before refusing | CLOSED | `state-store.js:217` `foreign_key_check` throws `DUMP_TORN` at the end of `restoreDump`, inside `fn`, so `tx` (`state-store.js:232-238`) never reaches `writeDump`. Test: torn-dump row now asserts `plans.jsonl` bytes unchanged after the refusal. |
| F-66-3 LOW crash tmp files staged with backup paths | CLOSED | `state-store.js:171` `.gitignore` lines add `state/*.tmp`; test asserts the line in `.planning/.gitignore`. |

No new CRITICAL/HIGH in the 66-03 diff (3 product lines, 1 test row plus 3 assertions).

Tests: `node --test tests/store/store.test.js tests/store/state-migrate.test.js tests/store/state-cli.test.js get-shit-done/bin/project-upgrade.test.js` on HEAD: 82 tests, 82 pass, 0 fail (`.tmp/66-reverify-store.log`). Full suite `.tmp/66-03-full.log` 3439/3439 pass. Form note: that log's mtime (23:41) precedes the 157fc841 commit time (23:42); the targeted re-run above is on the committed tree.

## Goal Achievement (initial verification, unchanged except truth 2)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Every store write writes `.planning/state/<table>.jsonl`, sorted by key, inside the same transaction; identical stores give identical bytes | VERIFIED | `state-store.js` `tx` calls `writeDump` only for the outermost transaction before commit; `dumpText` orders by PK columns. Tests: store.test.js byte-identical and rollback rows. |
| 2 | `state migrate` with no store restores every table from the dump; DECISIONS.jsonl writer removed, legacy imported once and deleted | VERIFIED | Happy path as before; dispatch-only dump now restores and imports (F-66-1 closed above). |
| 3 | `VACUUM INTO` snapshot at phase/milestone complete and `state snapshot`; `.gitattributes` binary; restore prefers the dump | VERIFIED | `state-store.js snapshot`; `withSnapshot` after commit for phase/milestone complete; `GIT_FILES` binary attribute. |
| 4 | project upgrade and new-project put dump and snapshot under git; npm test green; small | VERIFIED | `project-upgrade.js applyProject` adds `STATE_BACKUP_PATHS`; full suite 3439/0 fail. |

## Findings (final review)

- F-66-1 MEDIUM: closed by 157fc841 (see table).
- F-66-2 LOW: closed by 157fc841.
- F-66-3 LOW: closed by 157fc841.

Form notes (not gaps): SUMMARYs state red-first was not observed per row; product net lines +136 vs planned +90; 66-03 test row omits the lease-row assertion named in the gap's fix text.

### Anti-Patterns Found

None open. No logical-cohesion finding.

### Gaps Summary

None. All three findings closed with on-disk evidence; no CRITICAL/HIGH open.

---

_Verified: 2026-12-17T23:59:00Z; re-verified 2026-12-18T00:10:00Z_
_Verifier: Claude (gsd-verifier)_
