---
phase: 69-git-phase-claims
verified: 2026-12-18T17:45:28Z
status: gaps_found
ui_qa_ran: false  # Infrastructure phase: CLI and workflow text only, no rendered files
open_critical_high: 1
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
gaps:
  - truth: "A rejected push pulls, imports and re-checks, and the loser does not start the phase (ROADMAP 69 criterion 1; threat T1)"
    status: failed
    failure_type: semantic_stub
    reason: "upstreamOwner reads the first dump line of claim:<k> from @{u}, not the head; a union-merged upstream dump with the superseded line first makes the loser see the phase as free, keep its own claim and start it (probe P4)"
    artifacts:
      - path: "get-shit-done/bin/phase-claims.js"
        issue: "upstreamOwner (lines 110-115) uses .find over the key's lines instead of the prev/greatest-rev head rule of state-store.js resolveKey (372-383)"
    missing:
      - "Select the head line for the key (drop lines whose rev is in another line's prev, take the greatest rev) via a helper exported from state-store.js"
      - "Claims test: upstream dump with the superseded claim line first; the stale clone gets lost and starts another phase"
---

# Phase 69: Git phase claims Verification Report

**Phase Goal:** Two people running roadmaps never build the same phase: starting a phase claims it through git and the loser is told and offered the next free phase.
**Verified:** 2026-12-18T17:45:28Z (HEAD 0bbe35d6)
**Status:** gaps_found
**Re-verification:** No (final review pass 2 merged with verification; pass 1 findings carried in 69-REVIEW.md)

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|---|---|---|
| 1 | `--start` records the owner (git email) in `claim:<phase>` and commits the dump | VERIFIED | `claimPhases` -> `takeClaims` (phase-claims.js:148-150, `writeClaim` :36-39); commit via `commitStateIfTracked`. Test "claims the started phase under the git email and commits once". Deviation from "on the phase row": kv row, judged meeting intent in pass 1 (A-e1wrh2). |
| 2 | The claim is pushed at once when a remote exists, upstream or not | VERIFIED | `pushClaim`/`pushNewBranch` phase-claims.js:83-100. Test "run branch with no upstream"; probe P1 (remote named `team`). |
| 3 | A rejected push pulls, imports and re-checks; the loser does not start the phase | FAILED | Holds when the upstream dump has one line per key (race tests, probe P3), but `upstreamOwner` (phase-claims.js:110-115) reads the first line, not the head. Probe P4: superseded line first, the stale clone starts phase 1 held by A and overwrites the remote claim. HIGH-9. |
| 4 | The loser is told and offered the next free phase | VERIFIED | `claimRound` re-decides after a loss or pull; `claim.phases` lists `lost` with the owner. Tests "two clones race", "two runs start at once"; probe P3 (takes 3 after 1 lost and 2 held). |
| 5 | A phase claimed by another is never startable; `roadmap next` names the owner | VERIFIED | roadmap-dispatch.js:132-135 and the `ready` filter (`!claimedKeys.has(k)`); `claimed` list in every answer. Test "not offered; the probe names the owner and writes nothing"; dispatcher tests. |
| 6 | A claim ends on complete, park and fail | VERIFIED | `cmdRoadmapRecord` calls `endClaim` for `complete`, `park`, `fail`. Tests for all three. |
| 7 | `roadmap release` runnable by anyone frees a stale claim and records who | VERIFIED | `cmdRoadmapRelease`: refuses without email, writes `by`, `was`, a `claim_released` event, commits. Tests "release frees a stale claim", "stale claim is released by another clone". |
| 8 | No or unreachable remote: claim local, run continues, reported once, no retry loop | VERIFIED | `settle` (phase-claims.js:132-144); one push per round. Tests "no remote" (no notice), "unreachable remote" (GIT_TRACE: 1 push), "hanging remote" (timeout). |
| 9 | A skipped or failed claim commit is never reported published | VERIFIED | phase-claims.js:153. Test "commit was skipped"; probe P2 (hook failure). |
| 10 | Solo project sees no change beyond the claim commit | VERIFIED | No notice for `no_remote` (phase-claims.js:140); test asserts empty stderr. |

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `get-shit-done/bin/phase-claims.js` | claim read/write/end, git push/pull with deadlines | VERIFIED (defect HIGH-9) | 176 lines, imported by gsd-tools.js and claims.test.js |
| `get-shit-done/bin/gsd-tools.js` | `roadmap next --start` claim rounds, `roadmap release`, end on record | VERIFIED | wired in the `roadmap` subcommand router |
| `get-shit-done/bin/roadmap-dispatch.js` | claimed phases skipped and listed | VERIFIED | tests in roadmap-dispatch.test.js |
| `get-shit-done/workflows/execute-roadmap.md` | runner claim contract | VERIFIED | pinned by tests/execute-roadmap-wiring.test.js |
| `tests/store/claims.test.js` | real-git integration tests against bare remotes | VERIFIED | 22 pass |

### Key Link Verification

| From | To | Via | Status | Details |
|---|---|---|---|---|
| `roadmap next --start` | `takeClaims` | `claimPhases` | WIRED | events appended only after the last claim round |
| `takeClaims` (rejected) | loser decision | `upstreamOwner` | PARTIAL | wrong owner when the upstream dump holds several versions of the key (HIGH-9) |
| `roadmap record` | `endClaim` | complete/park/fail | WIRED | |
| `dispatch.next` | `claimed` filter | `input.claimed` | WIRED | |

### Requirements Coverage

| Requirement | Status | Blocking Issue |
|---|---|---|
| MILE-56 | BLOCKED | HIGH-9: a union-merged upstream dump defeats first-push-wins |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| get-shit-done/bin/phase-claims.js | 112 | first-match read of a multi-version dump | Blocker | duplicate phase build (HIGH-9) |
| get-shit-done/bin/phase-claims.js | 95-100 | no base-branch guard on push | Warning | LOW-10 |
| get-shit-done/bin/phase-claims.js | 125-130 | claim rewritten over a completed phase | Info | LOW-11 (documented limit) |

No logical-cohesion finding: phase-claims.js holds one concern.

### Gate evidence (Steps 8b, 8g-8j)

`captures/gates.txt`: `npm test` 3528 tests, 3528 pass, 0 fail, eval regress pass, `rc=0`; file time 18:40, after the last code commit 8921b30d (18:27). The project config has no `stack.gates` (legacy GSD tool repo); the npm test chain includes the repo's lint scripts (agnostic-lint, auto-mode-lint) and the eval regression gate. No migrations, no UI files (UI QA, E2E not required; `verify phase-gate 69` reports ui_qa, e2e_plan, docs not required). Every new implementation file is exercised by `tests/store/claims.test.js` or `roadmap-dispatch.test.js`. No deferral of this phase's tests.

### Human Verification Required

None.

### Gaps Summary

One gap blocks the goal: HIGH-9. Fix `upstreamOwner` to pick the key's head by the store's own rule and add one test. Two LOW findings (LOW-10 base-branch push, LOW-11 claim over a completed phase) are listed with fixes in 69-REVIEW.md pass 2; per project policy they are fixed in the same fix dispatch. All eight pass-1 findings are closed on this tree.

---

_Verified: 2026-12-18T17:45:28Z_
_Verifier: Claude (gsd-verifier)_
