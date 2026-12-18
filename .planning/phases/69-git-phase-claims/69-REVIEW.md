---
phase: 69-git-phase-claims
pass: 2
passes: 2
reviewed_tree: e58d65ce
diff_base: 4b9db25a
open_critical_high: 0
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

# Phase 69 final review, pass 2 (fixed tree 0bbe35d6, independent)

Verdict: the pass-1 fixes hold, but one new HIGH remains: the loser reads the upstream owner from the FIRST dump line for the key, not from its head, so an upstream dump holding two versions of one claim row (a union merge pushed without a GSD write, a state Phase 67 supports) lets a second person start a held phase. Probe P4 reproduces it.

Evidence: `captures/69-pass2-probe.js` and `captures/69-pass2-probe.txt` (HEAD 0bbe35d6, temp repos and temp bare remotes only; rc=1 = one unexpected result, P4). `node --test tests/store/claims.test.js`: 22 pass, 0 fail. `captures/gates.txt`: npm test 3528 pass, 0 fail, rc=0, written 18:40 after the last code commit 8921b30d (18:27).

## Pass-1 findings, re-checked

| id | verdict | evidence |
|---|---|---|
| HIGH-1 | closed | `pushNewBranch` phase-claims.js:83-92 pushes `-u --porcelain <remote> HEAD`; a refusal fetches and sets the upstream, then returns `rejected`. Test "run branch with no upstream" (claims.test.js); probe P1 (only remote named `team`, fresh branch): pushed, upstream `team/v1.0-run`, remote holds `a@t`. |
| HIGH-2 | closed | phase-claims.js:153 returns `local` before any push when the commit failed or was skipped. Test "commit was skipped"; probe P2 (pre-commit hook exits 1): `local/commit_failed`, one stderr line, remote HEAD unchanged, phase still starts. |
| MEDIUM-3 | closed | `keepClaim` phase-claims.js:125-130; `claimRound` gsd-tools.js re-reads `roadmapInputs` and claims when `attempt.pulled` (`again`). Tests "pull that brings a completion" and "competing version"; probe P3: the same pull that lost phase 1 brought C's claim on 2, and the re-decision takes 3 with no second refused round. |
| MEDIUM-4 | closed | execute-roadmap.md `--start` paragraph: ends on `claimed` only "once no coordinator of this run is live"; pinned by the wiring test. |
| LOW-5 | closed | `claimRound` is recursive, no `let`, no mutated set or array (gsd-tools.js `cmdRoadmapNext`). |
| LOW-6 | closed | `--porcelain` and `REJECTED_LINE` on stdout (phase-claims.js:15, 79). |
| LOW-7 | closed | `settle` prints no notice for `no_remote` (phase-claims.js:140); test "no remote" asserts empty stderr. |
| LOW-8 | closed | tests "fail record ends the claim" and the `owner: 42` malformed row. |
| DRY (checklist 6) | closed | `commitStateIfTracked` is the one commit guard (gsd-tools.js, used by `claimPhases` and `cmdRoadmapRelease`). |

## Pass-2 findings

HIGH-9 | get-shit-done/bin/phase-claims.js:110-115 | `upstreamOwner` takes the first line of `@{u}:kv.jsonl` whose key is `claim:<k>` (`.find`). The dump can hold several versions of one key: `merge=union` keeps both sides of a conflicting hunk, ours first, and Phase 67 supports a merge committed and pushed without GSD (ROADMAP 67 criterion 2). The import picks the head by `prev` and greatest rev (state-store.js:372-383 `resolveKey`); `upstreamOwner` does not. When the superseded line comes first, the loser reads `owner: null`, treats the phase as free, `keepClaim` resolves the import conflict to its own version (phase-claims.js:125-129) and it starts the phase the remote assigns to someone else. Probe P4: A holds claim:1 on the remote, the released (superseded) line precedes A's head line; stale clone B returns `[["1","pushed","b@t"]]`, `phase: 1`, and overwrites the remote claim to `b@t`. Both people build phase 1, which is the outcome the phase exists to prevent (threat model T1 control). | Fix: in `upstreamOwner`, collect every line of the key, drop those whose `rev` appears in another line's `prev`, and take the greatest `rev` of the rest (the `resolveKey` rule; export a small head helper from state-store.js rather than copying it). Add a claims test that pushes an upstream dump with the superseded line first and asserts the stale clone gets `lost` and starts another phase.

LOW-10 | get-shit-done/bin/phase-claims.js:95-100 | The claim push has no base-branch check. On a run that took the branch guard's "override" (execute-roadmap.md branch_guard), `git push` (or `push -u origin HEAD`) publishes the caller's base-branch commits to the shared base branch. T9 accepts publishing "the run branch, the caller's own", which does not hold on the base branch. | Fix: when HEAD is the base branch (`resolveBaseBranch`, else main/master), skip the push and settle `local` with push `base_branch` (one notice). One test row.

LOW-11 | get-shit-done/bin/phase-claims.js:125-130 (documented limit in 69-FIX-SUMMARY) | After a pull that brings another person's completion of phase k, `keepClaim` rewrites `claim:k` as ours (owner = us) over the ended row and the settle commit pushes it. It is invisible while the phase is done (`claimedList` skips done phases, roadmap-dispatch.js:132), but the remote now says we hold a phase we never started; if that phase is reopened, it is reported as ours and blocks its finisher until a release. | Fix: in `keepClaim`, do not rewrite a row whose current value is an ended claim with `reason: 'complete'`; settle that phase as `lost` with owner null (not started). Extend the "pull that brings a completion" test to assert the remote `claim:1` owner is null.

## Judgements requested by the dispatch

- No-upstream push, skipped-commit no-push, post-pull recompute: all three re-probed independently and hold (P1, P2, P3 above).
- Server-side authz: none applies (T10). `roadmap release` refuses without `git config user.email` and records `by` (gsd-tools.js `cmdRoadmapRelease`).
- Threat model: T1 is the control HIGH-9 breaks; add T15 "upstream dump holds several versions of a claim row" with the head-selection fix as its control.

## Code-style checklist (code-style.md section 8), fixed tree

1. Result values: yes (git edge returns `{ ok }`; `error()` is the CLI exit edge).
2. Immutability: yes (no `let`, no mutated input in the new code).
3. Dispatch: yes (`pushOutcome` is a ternary over four outcomes; acceptable, under the four-branch table rule).
4. Purity: yes; git and clock at the edge (`at` passed in).
5. Size: phase-claims.js 176 lines, single purpose; gsd-tools.js grandfathered.
6. DRY: yes after `commitStateIfTracked`. HIGH-9's fix must reuse the store's head rule, not copy it.
7, 8. Names and single-purpose functions: yes.

## Form notes (not gaps)

- `pushNewBranch` with two or more remotes and none named `origin` reports `unreachable` (the push to `origin` fails); the outcome is correct (local, one notice), only the reason word is imprecise.

# Phase 69 re-check of pass-2 findings (fixed tree e58d65ce)

Verdict: HIGH-9, LOW-10 and LOW-11 are closed. No CRITICAL or HIGH is open.

Evidence: `captures/69-reverify-probe.js` and `captures/69-reverify-probe.txt` (HEAD e58d65ce, temp repos and temp bare remotes only, rc=0, P1-P6 as expected). This is the pass-2 probe with `git.base_branch: trunk` in the fixture: after LOW-10 a clone on the remote's default branch is on its base branch (`resolveBaseBranch` falls back to `origin/HEAD`) and correctly does not push, so the unmodified pass-2 probe now reports P3/P4 `local/base_branch` by design. P5 and P6 are new: base branch resolved from `origin/HEAD` with no config, and solo with no remote. `node --test tests/store/claims.test.js`: 24 pass, 0 fail. `captures/gates.txt`: npm test 3530 pass, 0 fail, rc=0 (committed with e58d65ce).

| id | verdict | evidence |
|---|---|---|
| HIGH-9 | closed | `upstreamOwner` (phase-claims.js:112-117) filters every line of the key and takes `newestVersion` (state-store.js:388-392), a thin wrapper over the import's `resolveKey` (state-store.js:374-384); no copy of the rule. Test "superseded claim line first"; probe P4: superseded line first, stale clone B gets `[1, lost, a@t]`, takes phase 2, remote `claim:1` stays `a@t`. Before the fix the same probe gave `[1, pushed, b@t]` (captures/69-pass2-probe.txt). |
| LOW-10 | closed | `pushClaim` (phase-claims.js:95-102) returns `base_branch` when HEAD is the resolved base branch (`resolveBaseBranch` passed in by `claimPhases`, gsd-tools.js:12035; main/master when none), after the `no_remote` check, so the solo flow is unchanged (probe P6: `local/no_remote`, empty stderr). `settle` prints one notice. Test "HEAD on the base branch"; probe P5: `local/base_branch`, one stderr line, remote unmoved. Both push sites (first and post-pull) pass `baseBranch`. |
| LOW-11 | closed | `keepClaim` (phase-claims.js:127-137) resolves a conflict to a `complete` version and never rewrites a `complete` row; `takeClaims` settles those keys `lost` with owner null. The completion test asserts `[1, lost, null]`, remote `claim:1` owner null, local `reason: complete`. |

## Notes (not findings)

- `newestVersion` inherits `resolveKey`'s `DUMP_CORRUPT` throw (two lines with one rev and different content). It runs outside `runStore`, so it reaches the CLI edge `main().catch` (gsd-tools.js:15787), which prints `DUMP_CORRUPT: ...` and exits 1. The next store import of the same pulled dump refuses with the same code, so the outcome matches the store's contract; it is not a new failure mode.
- With LOW-10, a team that shares claims must run on a shared run branch, not on the base branch; the notice names this. This is the intended contract (T9).
- Code-style checklist on the diff: result values yes; immutability yes (no `let`, `lost` built by spread); dispatch: the `settle` notice is a nested ternary of three arms, under the four-branch table rule; DRY yes (head rule reused); single-purpose yes.
