---
phase: 65-parallel-dispatch-and-worktree-reaper
verified: 2026-12-17T22:00:00Z
verified_commit: 0c3fa063
status: passed
ui_qa_ran: false  # no UI files: CLI/tooling repo
open_critical_high: 0
passes: 2
re_verification:
  previous_status: gaps_found
  gaps_closed:
    - "worktree reap keeps a lane holding a nested worktree and reports it (criterion 3, F65-08, fix e337c46f)"
    - "Parallel phase start reliable (F65-04): per-phase worktree lanes, --exclude, --plan leases (fix 9c81ebc2)"
  gaps_remaining: []
  regressions: []
---

# Phase 65: Parallel dispatch and worktree reaper - Verification Report

**Phase Goal:** The roadmap dispatcher returns every ready phase up to a cap, finish-first; the phase dispatcher returns every ready file-disjoint plan up to a cap; worktrees are registered in the store and orphans are reaped.
**Verified:** 2026-12-17 at HEAD 0c3fa063 (diff 025554e1..HEAD)
**Status:** passed (final review pass 2 re-check: F65-08..F65-11 closed in e337c46f, 0 open CRITICAL/HIGH)
**Re-verification:** Yes (after fix 9c81ebc2, 9f96a815)

## Observable Truths

| # | Truth | Status | Evidence |
|---|---|---|---|
| 1 | `roadmap next` returns all dependency-ready phases up to `parallel.max_phases` (default 2), finish-first, with free slots; execute-roadmap prose spawns every returned phase in parallel | VERIFIED | roadmap-dispatch.js:136-137 cap (default 2) minus excluded; :148-151 ready = not done/blocked/excluded with all deps done; :152 started (resumed or gap_pending) before fresh, sliced to free; :156 `phases` + `free_slots`, top-level fields of the first item kept (output shape compatible); :165 `nothing_ready` with `free_slots`. Config: gsd-tools.js:472,484 `posInt` default 2; :11936 passes `max_phases`; `--exclude` ungated at :11928. Prose: execute-roadmap.md:121 "Spawn a coordinator for EVERY entry of `phases` as background Agent calls in one message", :423 cap and exclude rule. `workflow.parallel_phases` / `parallel_opportunities: []` gone (`git grep -n -e parallel_phases -e parallel_opportunities -- get-shit-done/workflows get-shit-done/references` empty). |
| 2 | Ready plans returned up to `parallel.max_plans` (default 2) when file-disjoint and dependency-free; planner assigns them one wave; overlap and lease checks stay the gate | VERIFIED | gsd-tools.js:2752-2757 `ready`: incomplete, deps done, sorted by wave/id, joined only when autonomous and `planOverlap.overlap(...)` is empty, capped at `max_plans`; output `ready`, `max_plans`. Reuses plan-overlap.js `planInfo`/`overlap` (no copy). planner-detail.md group_into_plans rule 1 (same wave for dependency-free disjoint plans). execute-phase.md:133 keeps `plan overlap`, `claims check` and `dispatch begin --role executor --plan` as the gate. |
| 3 | (F65-08 fixed in e337c46f: reap/remove keep a lane holding a nested worktree, `contains_worktree`; probe captures/65-recheck2-probe.txt) Worktrees registered (path, branch, phase/plan, owner pid, lease); `worktree reap` removes clean orphans, reports dirty ones; runner reaps at start; rerun works when the old branch exists | VERIFIED | state-store.js migration v3 `worktrees` (path, branch, base, phase_id, plan_id, owner_pid, owner_start, lease_id). worktrees.js:36-67 add (registry check + git + row in one immediate tx via gsd-tools.js:11855-11868); :54 attaches an existing `wt/` branch instead of `-b`; :49-58 adopts an orphan row. :83-102 reap: owner gone (dispatch-lease `ownerGone`, reused via export) and clean+merged -> removed; dirty/unmerged -> `kept` with reason; no owner -> `owner_unknown`. Runner: execute-roadmap.md:108 reaps at start; execute-phase.md:136-142 uses `worktree add/remove/reap`, raw `git worktree`/`git branch -D` prose removed. |
| 4 | Synthetic roadmap (two independent + one dependent) dispatches the first two together and the third after both; npm test green | VERIFIED | roadmap-dispatch.test.js "1 and 2 start together; 3 waits for both" (CLI over a real fixture: `[1,2]`, `free_slots 0`, `nothing_ready` after finishing 1 with 2 live, `[3]` after both). Affected tests run by the verifier: roadmap-dispatch, plan-worktree, dispatch-lease, store, state-migrate, execute-roadmap-wiring: 124/124 pass; gsd-tools.test.js "ready set": 3/3 pass. Full `npm test` 3414 pass per 65-02 SUMMARY and the dispatch (not re-run, as instructed). |

### Hard constraints

| Constraint | Status | Evidence |
|---|---|---|
| Store is the single file state-store.js; helper only with 2+ callers | MET | state-store.js gains only migration v3 (no helper). worktrees.js holds command logic with its own SQL, the same pattern as dispatch-lease.js and decisions.js (`git grep -l "db.prepare" -- get-shit-done/bin/*.js`). |
| Surface stays `gsd-tools`; no DAO, classes, error hierarchies | MET | `case 'worktree'` gsd-tools.js:14205; worktrees.js exports plain functions returning `{ out }` / `{ error }`. |
| Ported command keeps CLI args and JSON shape | MET | `roadmap next` keeps top-level `action/phase/args/model/resumed/log`; `phase-plan-index` only adds fields. |
| Removed-behaviour tests rewritten, not skipped; npm test green | MET | parallel_phases tests rewritten (roadmap-dispatch.test.js), no `skip` added; plan-worktree.test.js rewritten against `gsd-tools worktree`. |

### Owner rules (no over-engineering, reuse)

One new module (worktrees.js, 104 lines) with three callers' worth of commands; owner liveness reused from dispatch-lease.js, overlap from plan-overlap.js. Dead `parallelization` sub-keys removed from templates/config.json. No over-engineering found.

## Final review findings (rule 10/11)

No CRITICAL/HIGH. LOW, non-blocking:

- LOW F65-01 worktrees.js:96 - reap returns `{ error }` mid-loop after earlier drops; the tx commits those row deletions (tx does not roll back on a returned error, state-store.js:142) but their `worktree_reaped` events are not inserted. Fix: insert the events gathered so far before returning the error, or return them in the error result.
- LOW F65-02 worktrees.js:72 - `remove --path` looks up `path.resolve(given)` while rows store a realpath (:45); on macOS a `/var/...` path misses the `/private/var/...` row and returns `removed: false`. Workflows use `--phase/--plan`, so no current caller is affected. Fix: `fs.realpathSync` when the path exists.
- LOW F65-03 DRY: the positive-integer default-2 rule exists twice (gsd-tools.js:472 `posInt` and roadmap-dispatch.js:136). Fix: rely on the loadConfig value or export one helper.
- INFO: a dirty orphan kept by reap blocks every new `worktree add` (worktrees.js:47-48) until that plan is rerun; this is the planned A-05 behaviour (65-02 plan truth 3) and execute-phase.md:136 falls back to serial, so parallelism, not correctness, degrades.

## Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| none | - | no stubs, TODOs or placeholders in the phase diff; no logical_cohesion finding | - | - |

## Gates

No `stack.gates` in `.planning/config.json` of this repo and no gate scripts shipped; no captures/gates.txt (same as phases 63-64). UI QA: no UI files. Step 8i: no tier-delta gate.

## Gaps Summary

Final review (65-REVIEW.md, probe captures/65-review-probe.txt 14/14 PASS): criteria 1-4 hold at the code level, but F65-04 (HIGH) - default-on parallel phases share one checkout with no per-phase worktree and no effective cross-phase overlap gate - makes criterion 1's parallel start unreliable. MEDIUM F65-05 and LOW F65-01/02/03/06 are listed there with fixes.

_Verified: 2026-12-17_
_Verifier: Claude (gsd-verifier)_
