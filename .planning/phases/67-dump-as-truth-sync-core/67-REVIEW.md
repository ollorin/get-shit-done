---
phase: 67-dump-as-truth-sync-core
review: final
format: v2
status: passed
passes: 2
open_critical_high: 0
verified: 2026-12-18T15:20:00Z
---

# Phase 67 final review (pass 1 f8d52920, pass 2 6f05f761, re-check 79897135)

Findings are from `67-VERIFICATION.md` (pass 1, pass 2, re-check).

| id | sev | state | owner | what | fix |
|---|---|---|---|---|---|
| F-67-1 | MED | closed | 67 | converge test did not cover plan status changes | 6f05f761 |
| F-67-2 | LOW | accepted | A-d6jabb | `migrate` commits v5 before import; corrupt dump leaves schema upgraded, no row change | accepted by design |
| F-67-3 | LOW | accepted | A-u8d3ov | legacy integer event/item ids from diverged clones collide | accepted, pre-existing single-clone v1.16 |
| F-67-4 | MED | closed | 67 | pre-v5 `worktree_add` events keep absolute paths in the dump | 79897135 |
| F-67-5 | LOW | closed | 67 | union-merged views stale after import (partial in 6f05f761, completed as P2-2) | 79897135 |
| F-67-6 | LOW | accepted | A-k2sp0j | `prev` grows without bound on hot rows (T12) | accepted by design |
| F-67-7 | LOW | accepted | A-f8d08b | coded throws and `lastId` in state-store.js | accepted, pre-existing module pattern |
| F-67-8 | LOW | accepted | A-v1lma9 | review-gate.js imports ID_SUFFIX from decisions.js | accepted, no business value |
| F-67-9 | INFO | closed | 67 | newer-GSD column refusal gives no upgrade hint | 6f05f761 |
| P2-1 | HIGH | closed | 67 | non-pk UNIQUE violation on import (`one_active_milestone`) refuses every command as DUMP_TORN | 79897135 |
| P2-2 | MED | closed | 67 | stale views after a read-only first command post-pull | 79897135 |
| P2-3 | LOW | closed | 67 | `SELECT rowid, *` left legacy milestone rev empty | 79897135 |
| P2-4 | LOW | closed | 67 | run_events conflict broke `state conflicts` / resolve | 79897135 |

## Pass 2 and re-check

- P2-1 closed by 79897135 (migrateV6 drops the three non-pk milestones indexes); the independent re-check ran two clones with different active milestones in both pull orders: all commands exit 0, identical rows, no `DUMP_TORN` (VERIFICATION, Re-check).
- 6a37a772 makes the unchanged-dump timing test CPU-time based (no finding).
- Tests: `tests/store/*.test.js` 132/132 at pass 2; executor full suite 3492 pass 0 fail.

open_critical_high: 0.
