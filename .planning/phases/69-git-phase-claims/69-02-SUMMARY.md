---
requirements-completed: [MILE-56]
---
# Plan 69-02 summary: remote phase claims (first push wins)

ui_qa_ran: false # CLI, no rendered files

Commits (branch feature/multi-user-project-state):
- f5db7794 feat(69-02): claim push, first push wins, loser takes the next phase
- 9b55ba02 docs(69-02): runner claim contract, end-of-run conflicts, changelog
- fa74f9c9 refactor(69-02): drop the redundant lost-phase log filter
- (this commit) docs(69-02): summary and mutant capture

## What changed
- `phase-claims.js`: `pushClaim` (no_remote, no_upstream, rejected, timeout, unreachable, pushed), `pullUpstream` (aborts a failed merge), `upstreamOwner` (reads `@{u}:.planning/state/kv.jsonl`, not the local store), `takeClaims` (write, commit, push; a refused push pulls, yields the keys the upstream holds for others, commits the yield, pushes once more), `settle`. The git runner now returns stderr and `timedOut`.
- `gsd-tools.js`: `claimPhases` delegates to `takeClaims`; `cmdRoadmapNext --start` loops: a lost phase is dropped, the dispatch is recomputed from fresh claims, the next free phase is claimed. Each phase is tried once. `phase_start` events are appended after the last attempt.
- `execute-roadmap.md`: claim paragraph before the action table; part C step 1b runs `state conflicts`.
- `tests/store/claims.test.js`: 7 new cases (17 total): two clones race, simultaneous race, stale release, no remote, unreachable, timeout, pull conflict.
- `tests/execute-roadmap-wiring.test.js`: claim-contract pin. CHANGELOG `[Unreleased] / Added` entry.

## Evidence
- `node --test tests/store/claims.test.js`: 17 pass, 0 fail (`.tmp/69-02-t1.log`).
- Consumers (`dispatcher-dry-run`, `fix-round-6`, `fix-round-16`, `roadmap-truth`): 0 fail. Wiring test: 33 pass, 0 fail.
- `npm test`: 3523 pass, 0 fail, rc 0 (`.tmp/69-02-full.log`, local).
- Mutants (`captures/69-02-mutants.txt`): M1 owner from merged store, M2 no yield, M3 deadline ignored, M4 unreachable retried, M5 no-remote branch removed, M7 failed pull not aborted: all red on named tests. M6 (lost `phase_start` still logged) survived; the filter it targeted was removed (fa74f9c9) because the final decision never offers a lost phase.
- Timeout probe: `execFileSync('git', ['push'], { timeout: 500, env: { GIT_SSH_COMMAND: 'sh -c "sleep 5" --' } })` returns `code: ETIMEDOUT` after about 503 ms. The timeout test uses that remote and calls `takeClaims` directly with `deadlineMs: 500`, because the CLI has no deadline flag.
- `verify phase-gate 69 --pre-verifier` reports only a form error on 69-01-SUMMARY.md (no `plan complete` row). That is 69-01's record, not changed here.

## Deviations from the plan text
- Plan said the no-remote row carries `reason: no_remote`. Existing test 1 pins `reason: 'committed'` and another pins `'commit_skipped'`, so `reason` keeps the commit outcome. The push outcome sits in a new `push` field (`no_remote`, `unreachable`, `timeout`, `pull_failed`, `second_rejected`, `yield_failed`, `pushed`); `status` is `pushed | local | lost`.
- The plan's race fixture (phase 2 offered while 1 is claimed) is impossible: 2 depends on 1. The race tests use phases with no dependencies and `max_phases: 1`.
- Added a pre-pull commit (`chore(gsd): state before claim pull`). Events appended after the last commit made `git pull` refuse a dirty tree; the race test found it.
- Added the pull-conflict row: threat T6 names it, the plan's row list did not.
- Runner text: `roadmap release` and `claimed` appear in the claim paragraph before the action table; only `state conflicts` is inside part C (step 1b). The wiring test pins exactly that.
- The `lost` entry reason is `claimed_by_other`, and its `push` is `rejected`. Each pull-then-push is one attempt; a loss starts one more attempt.

## Open
- A pull whose upstream row is absent or released (owner null) keeps the local store row. The import keeps the greater rev, so a release that races our claim can overwrite it locally. Not tested; the threat model has no row for it.
- `commit_docs: false` makes the yield commit `commit_skipped`, so the claim is reported `local` (`yield_failed`) and not pushed again. Not tested.
- Worst case per claim attempt is push, pull and push at 20 s each (CHANGELOG says so). A loss starts another attempt, so the bound grows with the number of lost phases in one command.

## Self-Check: PASSED
