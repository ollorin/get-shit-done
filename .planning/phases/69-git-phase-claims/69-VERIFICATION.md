---
phase: 69-git-phase-claims
verified: 2026-12-18T18:10:00Z
status: passed
ui_qa_ran: false  # Infrastructure phase: CLI and workflow text only, no rendered files
open_critical_high: 0
passes: 2
pass_1:
  HIGH-1: closed
  HIGH-2: closed
  MEDIUM-3: closed
  MEDIUM-4: closed
  LOW-5: closed
  LOW-6: closed
  LOW-7: closed
  LOW-8: closed
pass_2:
  HIGH-9: closed
  LOW-10: closed
  LOW-11: closed
re_verification:
  previous_status: gaps_found
  gaps_closed:
    - "A rejected push pulls, imports and re-checks, and the loser does not start the phase (HIGH-9)"
  gaps_remaining: []
  regressions: []
---

# Phase 69: Git phase claims Verification Report

**Phase Goal:** Two people running roadmaps never build the same phase: starting a phase claims it through git and the loser is told and offered the next free phase.
**Verified:** 2026-12-18T18:10:00Z (HEAD e58d65ce)
**Status:** passed
**Re-verification:** Yes, after gap closure e58d65ce (HIGH-9, LOW-10, LOW-11 re-checked; 69-REVIEW.md section "re-check of pass-2 findings")

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|---|---|---|
| 1 | `--start` records the owner (git email) in `claim:<phase>` and commits the dump | VERIFIED | `claimPhases` -> `takeClaims` (phase-claims.js:148-150, `writeClaim` :36-39); commit via `commitStateIfTracked`. Test "claims the started phase under the git email and commits once". Deviation from "on the phase row": kv row, judged meeting intent in pass 1 (A-e1wrh2). |
| 2 | The claim is pushed at once when a remote exists, upstream or not | VERIFIED | `pushClaim`/`pushNewBranch` phase-claims.js:83-100. Test "run branch with no upstream"; probe P1 (remote named `team`). |
| 3 | A rejected push pulls, imports and re-checks; the loser does not start the phase | VERIFIED | `upstreamOwner` (phase-claims.js:112-117) takes the key's head via `newestVersion` (state-store.js:388-392, the import's `resolveKey`). Test "superseded claim line first"; captures/69-reverify-probe.txt P3 and P4 (superseded line first: B gets `lost`, takes phase 2, remote stays `a@t`). HIGH-9 closed. |
| 4 | The loser is told and offered the next free phase | VERIFIED | `claimRound` re-decides after a loss or pull; `claim.phases` lists `lost` with the owner. Tests "two clones race", "two runs start at once"; probe P3 (takes 3 after 1 lost and 2 held). |
| 5 | A phase claimed by another is never startable; `roadmap next` names the owner | VERIFIED | roadmap-dispatch.js:132-135 and the `ready` filter (`!claimedKeys.has(k)`); `claimed` list in every answer. Test "not offered; the probe names the owner and writes nothing"; dispatcher tests. |
| 6 | A claim ends on complete, park and fail | VERIFIED | `cmdRoadmapRecord` calls `endClaim` for `complete`, `park`, `fail`. Tests for all three. |
| 7 | `roadmap release` runnable by anyone frees a stale claim and records who | VERIFIED | `cmdRoadmapRelease`: refuses without email, writes `by`, `was`, a `claim_released` event, commits. Tests "release frees a stale claim", "stale claim is released by another clone". |
| 8 | No or unreachable remote, or HEAD on the base branch: claim local, run continues, reported once, no retry loop | VERIFIED | `settle` (phase-claims.js:132-144); one push per round. Tests "no remote" (no notice), "unreachable remote" (GIT_TRACE: 1 push), "hanging remote" (timeout). |
| 9 | A skipped or failed claim commit is never reported published | VERIFIED | phase-claims.js:153. Test "commit was skipped"; probe P2 (hook failure). |
| 10 | Solo project sees no change beyond the claim commit | VERIFIED | `no_remote` returns before the base-branch check; no notice for it. Test "no remote" asserts empty stderr; probe P6. Base branch: `base_branch`, one notice, nothing pushed (test "HEAD on the base branch", probe P5; LOW-10). |

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `get-shit-done/bin/phase-claims.js` | claim read/write/end, git push/pull with deadlines | VERIFIED | 186 lines, imported by gsd-tools.js and claims.test.js |
| `get-shit-done/bin/gsd-tools.js` | `roadmap next --start` claim rounds, `roadmap release`, end on record | VERIFIED | wired in the `roadmap` subcommand router |
| `get-shit-done/bin/roadmap-dispatch.js` | claimed phases skipped and listed | VERIFIED | tests in roadmap-dispatch.test.js |
| `get-shit-done/workflows/execute-roadmap.md` | runner claim contract | VERIFIED | pinned by tests/execute-roadmap-wiring.test.js |
| `tests/store/claims.test.js` | real-git integration tests against bare remotes | VERIFIED | 24 pass on e58d65ce |

### Key Link Verification

| From | To | Via | Status | Details |
|---|---|---|---|---|
| `roadmap next --start` | `takeClaims` | `claimPhases` | WIRED | events appended only after the last claim round |
| `takeClaims` (rejected) | loser decision | `upstreamOwner` -> `newestVersion` | WIRED | head by the store's rule (HIGH-9 closed) |
| `roadmap record` | `endClaim` | complete/park/fail | WIRED | |
| `dispatch.next` | `claimed` filter | `input.claimed` | WIRED | |

### Requirements Coverage

| Requirement | Status | Blocking Issue |
|---|---|---|
| MILE-56 | SATISFIED | |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| (none open) | | | | HIGH-9, LOW-10, LOW-11 closed in e58d65ce |

No logical-cohesion finding: phase-claims.js holds one concern.

### Gate evidence (Steps 8b, 8g-8j)

`captures/gates.txt`: `npm test` 3530 tests, 3530 pass, 0 fail, eval regress pass, `rc=0`, committed with the fix e58d65ce (the last code commit). The project config has no `stack.gates` (legacy GSD tool repo); the npm test chain includes the repo's lint scripts and the eval regression gate. No migrations, no UI files (UI QA and E2E not required). Every implementation file is exercised by `tests/store/claims.test.js` or `roadmap-dispatch.test.js`. No deferral of this phase's tests.

### Human Verification Required

None.

### Gaps Summary

None. HIGH-9 (head selection), LOW-10 (base-branch push) and LOW-11 (claim over a completed phase) are closed on e58d65ce; all eight pass-1 findings stay closed. The unmodified pass-2 probe now reports P3/P4 as `local/base_branch` because its clones sit on the remote default branch, which LOW-10 correctly refuses to push; the re-verification probe runs the same scenarios on a run branch.

---

_Verified: 2026-12-18T18:10:00Z_
_Verifier: Claude (gsd-verifier)_
