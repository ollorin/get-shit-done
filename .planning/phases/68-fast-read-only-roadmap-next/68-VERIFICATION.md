---
phase: 68-fast-read-only-roadmap-next
verified: 2026-12-18T16:13:00Z
status: passed
ui_qa_ran: false  # Infrastructure phase: CLI only, no rendered files
open_critical_high: 0
passes: 2
---

# Phase 68: Fast read-only roadmap next Verification Report

**Phase Goal:** `roadmap next` answers in about a second on a large project and writes nothing unless the caller starts the phase through one explicit start form.
**Verified:** 2026-12-18T16:03:13Z (HEAD 6ee40ece)
**Status:** passed
**Re-verification:** No

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|---|---|---|
| 1 | One `git log` feeds every phase's commit lookup | VERIFIED | `get-shit-done/bin/review-gate.js:130-145` `fullLog` caches one `log HEAD` per (execGit, cwd); `readLog` filters by subject. All callers (`phaseCommits`, `untaggedPhaseCommits`, `lastSourceCommitTs`) go through `readLog`. Measured `log HEAD: 1` on 5 and 60 phases. |
| 2 | Git process count does not grow with phase count | VERIFIED | `state-store.js:122-134` memoizes `resolveStorePath` per `path.resolve(cwd)`. Measured 4 spawns for both bare and `--start`, on 5 and 60 phases (`captures/68-verifier-mutants.txt`). Test: `tests/roadmap-truth.test.js` spawn row; mutant M5 turns it red (247 vs 27). |
| 3 | About 1 s on a 60-phase fixture | VERIFIED | On an idle machine the bare probe took 818-900 ms and `--start` took 491-904 ms. Base 7ceea0fe~1 took 2870-2997 ms on the same fixture. No test asserts the time; this is a verifier measurement. |
| 4 | Same answer as before the change | VERIFIED | Base and HEAD both return `spawn_coordinator`, phase 4, on 60 phases. Test: the roadmap-truth equality row; mutant M4 (`startsWith`) turns it red. |
| 5 | A bare probe writes no `phase_start`, `gate_baseline`, `gap_cycle` or dump change | VERIFIED | `gsd-tools.js:12009-12036`: `closedPhaseKeys(cwd, true)` and the `appendEvent` loop run only `if (start)`. Test: the probe row in fix-round-16 (jsonl bytes and events unchanged). Mutants M2 and M2b turn it red. On the base tree the bare probe changed `state/*.jsonl`; on HEAD it does not. |
| 6 | `--start` logs `phase_start` once; a repeat logs nothing | VERIFIED | The repeat filter (`gsd-tools.js:12035`) is applied only under `start`. Test: three `--start` calls give exactly one `phase_start` and one `gate_baseline`; mutant M6 turns it red. |
| 7 | `execute-roadmap.md` uses the start form, and a grep test pins it | VERIFIED | The runner line `execute-roadmap.md:119` carries `--start`. The test in `tests/execute-roadmap-wiring.test.js` ("every roadmap next command ... uses --start") goes red under mutant M3. |
| 8 | A refused directory is not cached | VERIFIED | `findStorePath` throws before `storePaths.set`. The store.test.js row is red under mutant M1 (failure cached), so the open risk in the handoff is closed. |

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `get-shit-done/bin/review-gate.js` | readLog over one cached full log (WeakMap) | VERIFIED | Exists, substantive, used by every phase-commit caller |
| `get-shit-done/bin/gsd-tools.js` | cmdRoadmapNext writes only under `--start` | VERIFIED | Two `if (start)` gates; answer object unchanged |
| `get-shit-done/bin/state-store.js` | `storePaths` memo | VERIFIED | Used by `openStore` (`state-store.js:275`) |
| `get-shit-done/workflows/execute-roadmap.md` | runner uses `--start` | VERIFIED | Line 119 |

### Key Link Verification

| From | To | Via | Status |
|---|---|---|---|
| execute-roadmap runner | cmdRoadmapNext start path | `roadmap next --start` | WIRED |
| cmdRoadmapNext | phase completion truth | `makeTruthFn` → `phaseCommits` → `readLog` → `fullLog` | WIRED (spawn counts measured) |
| every store open | git common dir | `openStore` → `resolveStorePath` memo | WIRED |

### Requirements Coverage

| Requirement | Status | Blocking Issue |
|---|---|---|
| MILE-54 (fast, spawn count constant) | SATISFIED | none |
| MILE-55 (read-only probe, explicit start) | SATISFIED | none |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| none blocking | | | | The memo caches are process-scoped settled values. The only in-process commit (`cmdCommit`, `gsd-tools.js:2329`) returns without reading the log. `execGit` has a maxBuffer of 256 MiB (`gsd-tools.js:531`); this repo's full log is 0.7 MB. |

### Test Delta

- `npm test`: 3501 tests, 3501 pass, 0 fail (`.tmp/68-verify-full.log`).
- Seven mutants were run by the verifier, and every one was red (`captures/68-verifier-mutants.txt`). This closes the mutant runs that the 68-01 and 68-02 SUMMARYs left open.

### Form notes (not gaps)

- `verify phase-gate 68` was run before this report. It listed `missing_verification` (this file) and `missing_evidence` (no 68-REVIEW.md before this pass; it is written now). Both SUMMARYs carry the `plan complete` form error: the plan outcome is not recorded. The 68-01 frontmatter claims `tests/fix-round-7.test.js` and `roadmap-dispatch.test.js`, which are not in the diff (warning).
- `captures/gates.txt` is absent. The worktree has no `.planning/config.json` with `stack.gates`, which was also true for phase 67. The verifier ran `npm test` itself as the suite evidence.
- The spawn test exercises `--start` only. The verifier measured the bare probe separately: also 4 spawns (F-68-1). The prose of `execute-roadmap.md:121` ends "call `roadmap next` again" without `--start` (F-68-2, LOW, see 68-REVIEW.md).

### Gaps Summary

None. All three roadmap criteria hold on HEAD 6ee40ece.

---

_Verified: 2026-12-18T16:03:13Z_
_Verifier: Claude (gsd-verifier)_

Fix re-check (rule 12) of e3832f42: F-68-1 and F-68-2 closed. The bare `roadmap next` row (5 vs 60 phases) is in `tests/roadmap-truth.test.js`. `execute-roadmap.md:121` now says `roadmap next --start`. The widened wiring regex hits the old prose once and the new prose zero times, so it is not vacuous. Both test files: 54 pass, 0 fail (`.tmp/recheck.log`).
