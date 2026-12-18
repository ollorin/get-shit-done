---
phase: 67-dump-as-truth-sync-core
verified: 2026-12-18T14:26:22Z
status: passed
ui_qa_ran: false  # CLI store, no rendered files
open_critical_high: 0
passes: 2
pass1_carried:
  - "F-67-1 fixed (6f05f761, converge sets plan status)"
  - "F-67-2 accepted LOW"
  - "F-67-3 accepted LOW (plus P2-4)"
  - "F-67-4 raised to MEDIUM, fix recommended"
  - "F-67-5 partially fixed, reopened as P2-2 MEDIUM"
  - "F-67-6 accepted LOW"
  - "F-67-7 accepted LOW"
  - "F-67-8 LOW, cheap fix recommended"
  - "F-67-9 fixed (6f05f761, refusal names upgrade)"
gaps:
  - truth: "Every same-row conflict is reported with a resolve command and never blocks a run"
    status: failed
    failure_type: broken_chain
    reason: "Two clones that each activate a different milestone violate the one_active_milestone partial unique index on import; the upsert throws DUMP_TORN, so every command on the pulling clone refuses, state conflicts and state resolve included"
    artifacts:
      - path: "get-shit-done/bin/state-store.js"
        issue: "importTable :365-368 maps any constraint failure of the upsert to DUMP_TORN; non-pk unique indexes on milestones (one_active_milestone :19, milestones_version :110, name UNIQUE :13) are not treated as conflicts"
    missing:
      - "On a non-pk UNIQUE violation during import, apply what fits and keep the other row as a conflict (or drop one_active_milestone and enforce one active at write time), so the clone stays usable and state resolve settles it"
      - "merge.test.js case: two clones each activate a different milestone, pull, assert exit 0, one reported conflict, resolve converges"
---

# Phase 67: Dump-as-truth sync core Verification Report (review pass 1 of 2, storage risk)

**Phase Goal:** Two clones pulling each other's work in either order hold the same state with every row of both sides, no id collisions, no machine-local rows in git, every same-row conflict reported with a resolve command.
**Verified:** 2026-12-18T14:26:22Z at f8d52920 (code commits since 6c5fbac7)
**Status:** passed (0 CRITICAL/HIGH)
**Re-verification:** No

## Observable Truths

| # | Truth | Status | Evidence |
|---|---|---|---|
| SC1 | Every open imports a changed dump in the same tx; empty store imports; corrupt/torn/unknown refused with file:line, nothing written; unchanged dump cheap | VERIFIED | `openStore` state-store.js:236-239, `tx` :405-413 (import before fn, dump after), `importIfChanged` :372-403 (JSON/column/pk checks :388-391, deferred FK check :396-399, hash recorded only in tx :400), `changedDump` hash gate :313-318. `restoreFromDump`/`STORE_EMPTY` gone (git grep empty). Tests sync.test.js "corrupt line", "unknown column", "torn dump", "refused import writes nothing", "empty store imports", "upgrade from v1.16.0", "worktree at an older commit", "checkout an old commit", 10,000-row timing. Mutants 67-01: 10/11 killed. |
| SC2 | merge=union; rev/prev, one head per key; removal is status; both pull orders and rebase converge with every row | VERIFIED | `GIT_FILES` :269-272; triggers :192-194; `resolveKey` :329-340; removal: gsd-tools.js `cmdStateResolveBlocker` (UPDATE status), `renumberPhaseRows` content shift, `insertPhaseRow` revive. merge.test.js converge x3, third clone, probe case. Mutant "merge=union removed" 12 red, "superseded ignores prev" 5 red. |
| SC3 | Two heads: newer applied, other kept and reported; listing with who/when/resolve; resolve merges onward; empty listing exit 0 | VERIFIED | losers kept `importTable` :357-359 and re-dumped `dumpText` :258; one stderr line :401-402; `cmdStateConflicts`/`revAuthor`/`cmdStateResolve` gsd-tools.js; `resolveConflict` :425-436 (prev covers every head). merge.test.js both-edit, edit-vs-remove, same number, resolve both ways, concurrent resolves, empty listing. |
| SC4 | Random time-ordered event/item ids; random D-/A-/R- suffix; numbered ids still valid; no max+1 | VERIFIED | `newId` state-store.js:138-143, `ID_SQL` :149, execution-log.js:27, `nextId` decisions.js, `ID_SUFFIX` single owner (review-gate.js imports it). Sweep `git grep -n -E "INTO (run_events|state_items|milestones|decisions)\|Math.max\(.*\+ ?1\|lastInsertRowid"` finds no max+1 on a dumped store key (phase numbers are roadmap-chosen per A-15). merge.test.js 50 decisions + 500 events; old+new cite test. Mutants 67-02: 8/8 red. |
| SC5 | Leases out of dumped kv into local table; upgrade moves the row; dump holds no pid/path/lease | VERIFIED | `LOCAL_TABLES` :151, `dumpTables` :263, migrateV5 lease move :188, legacy lease line dropped on import :390-392, dispatch-lease.js readLeases/writeLeases on local_kv, worktrees.js `eventOf` strips path. sync.test.js "no dump file holds a lease..." greps leases/owner/owner_pid and the machine path in run_events.jsonl. |

A-13 judgment: sound. A full ancestor list makes "superseded" a correct causal test (a single-step prev makes a row edited twice between pulls a false conflict); it is still rev/prev with no tombstone and no merge base, so it refines D-02 without contradicting it. Cost is unbounded prev growth (T12, accepted; current largest kv line 21 KB is the ROADMAP view, not prev).

Tests: `node --test tests/store/sync.test.js tests/store/merge.test.js tests/store/store.test.js` 44/44 pass (this run). Executor full `npm test` log .tmp/67-04-full.log: 3492 pass, 0 fail, written after the last code commit 42af4f4d. Probes (throwaway, removed): plan insert/update on two clones across a rebase converged with 0 conflicts; disjoint CLI blockers merged with no conflict and a clean STATE.md.

## Findings (none CRITICAL/HIGH)

| id | sev | file:line | finding | fix |
|---|---|---|---|---|
| F-67-1 | MEDIUM | tests/store/merge.test.js converge | SC2's listed test names "phase/plan status changes"; converge uses `phase verdict` and no plan rows, and conflict tests set status in-process. Product holds (probe above), test does not prove it | add a plans row status change per clone to `converge` |
| F-67-2 | LOW | state-store.js:236-239 | `migrate` commits v5 before the import; a corrupt dump at upgrade leaves the schema upgraded (no row change). Next open refuses again, so no data harm | document, or accept |
| F-67-3 | LOW | state-store.js:180-184, :354-361 | legacy integer run_events/state_items ids from two clones that diverged before upgrading collide; an append-only event becomes a reported conflict and resolving drops one | accept (v1.16 was single-clone) or re-key legacy ids at upgrade |
| F-67-4 | LOW | .planning/state/run_events.jsonl ids 60, 61; roadmap-dispatch.js:230, :278 | pre-v5 worktree_add events in the committed dump keep absolute paths; free-text reason/error fields can carry paths. New events are clean | scrub `path` from legacy worktree events at upgrade |
| F-67-5 | LOW | state-store.js:372-403 | after a pull with a true conflict, union-merged ROADMAP.md holds both sections until a row-changing write (`roadmap analyze` returned two phase 5 entries; a no-op tx does not re-render). Per A-15 | accept, or re-render views after an import that changed rows |
| F-67-6 | LOW | state-store.js:194 | prev grows without bound on hot rows (T12 accepted) | none now |
| F-67-7 | LOW | state-store.js:196, :287, :333, :366, :380, :388, :391, :398; :138; decisions.js nextId `let id` | new coded throws ride openStore/tx into decisions.js:273, dispatch-lease.js:32, execution-log.js:39 (the module's existing throw contract, caught by runStore); module-level mutable `lastId` | consistent with baseline; no new pattern class |
| F-67-8 | LOW | review-gate.js:11 | importing `ID_SUFFIX` from decisions.js loads state-store and better-sqlite3 into review-gate for one regex | move `ID_SUFFIX` to a dependency-free module |
| F-67-9 | INFO | state-store.js:391 | a dump line with a column from a newer GSD refuses as DUMP_CORRUPT with no upgrade hint (deploy skew) | name the column in the refusal |

Size: state-store.js 438 lines (under 500); gsd-tools.js 15,701 lines, grandfathered, +~45 net. No over-engineering found: conflict listing and resolve are minimal, no new module.

## Process and form (not gaps)

- `captures/gates.txt` is absent and the worktree has no `.planning/config.json` `stack.gates` or STACK-PROFILE.md; the coordinator must write the gates capture before `verify phase-gate`.
- `phase verdict` not run by this verifier (brief: write only this file).
- 67-01 and 67-03 mutant runs were partly in place or uncaptured (67-03 has no capture file).
- `.planning/state/kv.jsonl` and `run_events.jsonl` are modified in the worktree (test/tool churn), not committed.

_Verified: 2026-12-18T14:26:22Z_
_Verifier: Claude (gsd-verifier)_

## Pass 2 (storage risk, independent, fixed tree 6f05f761)

**Status:** gaps_found, 1 HIGH open. Tests: `node --test tests/store/*.test.js` 132/132 pass (this run, log .tmp/p2-store.log). Probes ran in throwaway temp repos (two clones + bare origin, product CLI), then removed.

| id | sev | file:line | finding | fix |
|---|---|---|---|---|
| P2-1 | HIGH | state-store.js:365-368 (index :19) | Clone A starts milestone v2.0 (active), clone B starts v3.0 (active); B pulls. Import upserts both active rows, `one_active_milestone` fails, catch maps it to `DUMP_TORN: milestones.jsonl:3`. Probe: `state conflicts` on B exits 1 with that error; every command refuses, `state resolve` too, recovery needs a hand edit of the jsonl. Same class for `milestones_version` (:110) and `name UNIQUE` (:13) when ids differ (legacy integer ids). Parallel milestones are a stated owner plan | treat a non-pk UNIQUE violation as a conflict (hold the losing line in `conflicts`, keep the store usable) or drop the partial index and enforce one active at write time; add the two-milestone merge test |
| P2-2 | MEDIUM | gsd-tools.js:1776, state-store.js:229/:403 | F-67-5 fix is partial: `imported(db)` is per handle. If the first command after a pull is read-only (`state conflicts`, any init/read), it imports and records the hash; the next write's import is a no-op, so only its own views render. Probe: residue appended to union-merged ROADMAP.md survives `state conflicts` then `state update Status`. File readers (`roadmap analyze`) see doubled sections until a ROADMAP-changing write | set a `views_stale` row in local_kv inside the import tx; `withStateWrite` renders all views and clears it |
| P2-3 | LOW | state-store.js:190 | `SELECT rowid, *` on milestones (INTEGER PRIMARY KEY aliases rowid) yields no `rowid` key (verified: better-sqlite3 returns `{ id, ... }`), so `WHERE rowid = undefined` updates 0 rows and legacy milestones keep `rev ''`. Masked when the dump is imported at upgrade (normal case: dump line normalises to legacyRev and wins); without a dump a later edit gives other clones a false conflict | `SELECT rowid AS _rid, *` |
| P2-4 | LOW | gsd-tools.js:2167-2171, state-store.js:423/:435 | run_events has no rev/prev: a run_events conflict (only reachable via F-67-3 legacy id collision) makes `state conflicts` throw on `rev.startsWith`, prints `resolve ... undefined`, and `resolveConflict` would throw on `prev.split` | fix with F-67-3: re-key legacy integer ids at upgrade, or skip/auto-keep both for append-only tables |
| F-67-4 | MEDIUM (was LOW) | migrateV5 state-store.js:180-184 | goal says no machine-local rows in git; pre-v5 `worktree_add` events keep absolute home paths (this repo's working dump ids 60-61) and are re-dumped forever, leaking the user's home path to teammates | in migrateV5, `json_remove(data, '$.path')` on `worktree_%` events |

Checked and clean: no DELETE on a dumped table remains (`git grep -n "DELETE FROM" -- get-shit-done/bin` hits only knowledge DB, legacy migration, `conflicts`, local `worktrees`); store-only rows survive import (only dump keys are touched, :356); a refused import rolls back conflicts, rows and hash (all inside the immediate tx, :374-402; hash recorded only after FK check); writeDump's hash is recorded inside the same tx (:311); resolve sets prev to every head and their prevs (:435), a teammate sees one head (merge test); ids: events/items newId, decisions 26x10x36^4 random with local redraw, milestones id = sha1(version) (gsd-tools.js:3035); v1.16 dump (no rev, kv `leases`) imports and drops the lease (:392). Disjoint field edits on two clones gave 0 conflicts (probe).

Pass-1 accepted items: F-67-2, F-67-6, F-67-7 stay accepted (no data harm; throws are the module's existing contract). F-67-8 is a one-line move, fix it in the same dispatch. Style: new `let` at :138 (`lastId`), :389, decisions.js nextId `let id` are LOW, covered by F-67-7. No over-engineering found.

Note: `.planning/state/kv.jsonl` and `run_events.jsonl` were already modified in the worktree before this pass (pass 1 noted it); this pass wrote only this file.

_Pass 2 verified: 2026-12-18_
_Verifier: Claude (gsd-verifier)_

## Re-check (fix 79897135, independent)

**Status:** passed, 0 open CRITICAL/HIGH. Probes ran in throwaway temp repos; `.tmp/p21.sh`, `.tmp/v6chk.js`, `.tmp/v4chk.js` are the scripts.

- P2-1 closed: two clones with a shared bare origin, each ran `state migrate` from its own ROADMAP.md, then made its own milestone (v2.0, v3.0) the active one. Both pull orders: pull, `state conflicts`, `state update`, `roadmap analyze` all exit 0 on both clones, both end with two active milestones and identical rows. The only conflict listed is the ROADMAP view kv row, which resolves normally. No `DUMP_TORN`.
- migrateV6 (state-store.js:206-213) on a v5 store: milestones, phases, run_events and counts identical before and after, rev/prev preserved, triggers `milestones_rev_ins/upd` recreated, and an edit still bumps rev and appends prev. The three milestones indexes are gone. `foreign_key_check` 0, `integrity_check` ok. FKs are off during migrate (state-store.js:254), so the rebuild does not cascade into phases.
- v1.16 store (user_version 4 with data): upgrades to v6, every row kept, legacy revs filled (P2-3 closed), `leases` moved out of kv, worktree path removed from the event (F-67-4 closed) while other event data is kept.
- No dropped rows: `git grep -n "DELETE FROM" -- get-shit-done/bin` hits only knowledge DB, the v4 dedup migration, `conflicts`, `local_kv` and `worktrees`. No `ON CONFLICT(version|name)` remains.
- P2-2 (views_stale marker, gsd-tools.js:1776) and P2-4 (run_events resolve) are covered by the merge tests added in 79897135; both pass.
