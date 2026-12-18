---
phase: 69-git-phase-claims
pass: 1
reviewed_tree: f45aaf60
diff_base: 4b9db25a
open_critical_high: 2
---

# Phase 69 final review, pass 1 (storage risk)

Verdict: the goal is not met in the runner's default flow. Two HIGH findings: (1) a branch the runner creates has no upstream, so no claim is ever pushed (probe P2); (2) a claim whose commit was skipped or failed is reported `pushed` with no notice (probe P1). The race, release and end paths work as tested. `node --test tests/store/claims.test.js`: 17 pass, 0 fail.

Evidence: `captures/69-review-probe.js` and `captures/69-review-probe.txt` (the probe ran on f45aaf60, exit 0, in temp repos with temp bare remotes; nothing was pushed to origin).

## Findings

HIGH-1 | get-shit-done/bin/phase-claims.js:81, get-shit-done/workflows/execute-roadmap.md:53,123 | A remote exists but the run branch has no upstream, so the claim stays local. The `branch_guard` step creates the run branch with `git checkout -b` (execute-roadmap.md:53), and that branch gets no upstream until `git push -u` at PR time (execute-roadmap.md:351). Every claim before then returns `no_upstream`, so two people running the default flow never see each other's claims. Probe P2: `status: local, push: no_upstream`. ROADMAP 69 criterion 1 says "pushes at once when a remote exists". The workflow text (line 123, "when the branch has an upstream") and A-j2vwmo narrow that without a ruling. The tests hide the gap because `sharedProject` runs `push -u` (tests/store/claims.test.js:179). | Fix: in `pushClaim`, when a remote exists and `@{u}` does not resolve, run `git push -u <remote> HEAD` (the one remote, else `origin`). If that push is refused, run `git fetch <remote> <branch>` and `git branch --set-upstream-to <remote>/<branch>`, then return `rejected` so the existing pull path runs. Add a claims test where both clones start on a fresh `checkout -b` branch of the same name. Update execute-roadmap.md:123 and A-j2vwmo.

HIGH-2 | get-shit-done/bin/phase-claims.js:127-130 | A skipped or failed claim commit still runs the push, and the claim is reported as published. `takeClaims` ignores `committed.ok` and pushes anyway. With an upstream, `git push` succeeds with nothing new to send, `settle` reports `status: pushed`, and `notice` is null. The remote never receives the claim. Probe P1 (`commit_docs: false`): `status: pushed, reason: commit_skipped`, `remote has claim:1 = false`. A pre-commit hook failure (`commit_failed`) takes the same path. This contradicts A-j2vwmo ("commit_docs false ... local only, reported once"), and another person can then start the phase with no warning. | Fix: right after line 128, if `!committed.ok`, return `settle(ks, me, reason, reason, [])`. That reports `local` and prints the notice. Add a test: `commit_docs: false` plus `sharedProject` asserts `status: local`, one stderr line, and no `claim:1` on the remote.

MEDIUM-3 | get-shit-done/bin/gsd-tools.js:12085, get-shit-done/bin/phase-claims.js:134-137 | After a pull that loses nothing, the decision is not recomputed. The loop re-decides only when a phase was `lost` (line 12085). Phase 67 makes the dump the source of truth, so the pull at phase-claims.js:133 may bring in a completion or a release of the same phase. `upstreamOwner` returns `owner: null` for that row (line 100), so it does not count as lost. The run then logs `phase_start` from the decision made before the pull (gsd-tools.js:12092). Case A (traced, not probed): a clone that has not pulled since another person completed the phase starts it again. Case B (the SUMMARY's open item): an upstream release whose rev is greater can replace our claim in the store at import, and we still build the phase. | Fix: in `takeClaims`, after the pull, write our claim again for every key that is not lost and whose `readClaims(db).get(k) !== me`. Do it in the same `tx` as the yield. In `cmdRoadmapNext`, re-read the claims and re-decide after any attempt that pulled, not only after a loss. Add a test where the upstream holds `phase_complete` for the phase the stale clone tries to start.

MEDIUM-4 | get-shit-done/workflows/execute-roadmap.md:123 | The runner can end the run while its own coordinators are still running. "A `nothing_ready` answer with `claimed` ends the run" applies even when `nothing_ready` comes from this run's own live coordinators (`--exclude`). `dispatch.next` adds `claimed` to every answer (roadmap-dispatch.js:135). | Fix: change the sentence to "...ends the run once no coordinator of this run is live; until then treat it as `nothing_ready`". Extend the wiring test pin (tests/execute-roadmap-wiring.test.js:236) to match.

LOW-5 | get-shit-done/bin/gsd-tools.js:12075-12087 | Code style section 2: `let claims` and `let result` are reassigned inside the claim loop, and `tried` and `attempts` are mutated sets and arrays. | Fix: replace the loop with a recursive `claimRound(claims, tried, attempts)` that returns `{ result, attempts }`, or move it into phase-claims.js next to `takeClaims`.

LOW-6 | get-shit-done/bin/phase-claims.js:14,85 | Handler rule "classify on codes, never substring": a refused push is detected by a regex over stderr text, and that text can be localised. | Fix: run `git push --porcelain` and test for a line starting with `!` that contains `[rejected]`, or run with `LC_ALL=C` in the git env.

LOW-7 | get-shit-done/bin/phase-claims.js:117-119 | A solo project with no remote gets one stderr notice on every `--start`. ROADMAP criterion 3 says a solo project sees no change beyond the claim commit, and the PRD (US-6) requires the report only for an unreachable remote. | Fix: no notice when `push` is `no_remote`; the JSON still carries it. Update test claims.test.js:254 to expect 0 stderr lines.

LOW-8 | tests/store/claims.test.js | Untested branches: a `fail` record ending the claim (gsd-tools.js:12171 covers `fail`; tests cover only `complete` and `park`), and a non-string `owner` in `readClaims` (phase-claims.js:31; the SUMMARY names this gap). | Fix: add a `fail` record row, and one malformed-owner case in the existing malformed-row test.

## Judgements requested by the dispatch

- **Claim in kv `claim:<phase>` instead of on the phase row (A-e1wrh2):** this meets the criterion's intent. The owner is in the committed dump and travels through git. Union merge plus rev/prev collapse it per key, so a claim edit never conflicts with a phase-status edit from another clone. The race test (claims.test.js:206-220) shows the winner imports with zero conflicts. Form note: A-e1wrh2 is still `open`, and the ROADMAP 69 criterion 1 text still says "on the phase row". Close the decision with a ruling and note the deviation in the criterion.
- **Release-vs-race overwrite (SUMMARY open item):** real; covered by MEDIUM-3, case B.
- **`commit_docs=false` path untested:** it is untested and wrong. See HIGH-2.
- **Threat model:** T1, T2, T3, T5, T6, T7, T8 and T11 match the code and tests. T4 holds: every git call has `timeout: deadlineMs` (phase-claims.js:53) and none runs inside `store.tx` (`storeTx` at gsd-tools.js:12018 wraps only the store callbacks). The model has no row for HIGH-1 (no upstream), HIGH-2 (unpublished claim reported as pushed) or MEDIUM-3 (a completion or release brought in by the pull). Add T12 to T14 with the fixes above as their controls.
- **Server-side authz:** none applies. Git access is the only control (T10, PRD NFR Abuse). Release records `by` from `git config user.email` and refuses without it (gsd-tools.js:12101).

## Code-style checklist (code-style.md section 8)

1. Result values: yes. The phase-claims.js git runner catches at the edge and returns `{ ok }`. `error()` in gsd-tools.js is the existing CLI exit edge.
2. Immutability: no, see LOW-5.
3. Dispatch: yes. Every branch is a small guard or an early return; no chain of four or more.
4. Purity: mostly. `readClaims`, `writeClaim`, `endClaim` and `settle` are store or pure functions. Git runs only through the injected edge, and nothing async is dropped.
5. Module size: phase-claims.js is 149 lines and single-purpose. gsd-tools.js is already oversize; this phase adds 85 lines to it (grandfathered file).
6. DRY: the `commit_docs || isGitIgnored` commit guard appears twice (gsd-tools.js:12032-12034 and 12111-12113). Extract `commitStateIfTracked(cwd, config, msg)`. LOW, can be fixed together with LOW-5.
7, 8. Names and single-purpose functions: yes.

## Form notes (not gaps)

- `captures/gates.txt` is absent, so the phase gate capture was not run for this tree. VERIFICATION.md is not written (the dispatch allows the review alone).
- The mutant captures were hand-driven, not produced by `scripts/mutate/mutate.mjs` run.json records. M6 survived; it was ruled an equivalent mutant and its filter was removed in fa74f9c9.
- 69-01-SUMMARY has no `plan complete` row (69-02-SUMMARY notes this).
