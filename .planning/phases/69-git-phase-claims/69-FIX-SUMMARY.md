---
phase: 69-git-phase-claims
plan: 69-03
fixes: 69-REVIEW.md pass 1 (2 HIGH, 2 MEDIUM, 4 LOW)
---

# 69-03 fix summary

| Finding | Fix | Proof |
|---|---|---|
| HIGH-1 no upstream | `pushNewBranch` (phase-claims.js): `git push -u <remote> HEAD` (one remote, else origin); a refused push fetches, sets upstream, returns `rejected` so the pull path runs | test "run branch with no upstream" (both clones on fresh `checkout -b run`) |
| HIGH-2 skipped commit pushed | `takeClaims` returns `local` with the commit reason before any push | test "claim whose commit was skipped" (commit_docs false, one stderr line, remote has no claim) |
| MEDIUM-3 stale decision | `takeClaims` keeps ours for every key not lost (`keepClaim`: resolve row conflict to our version, rewrite a replaced row) and returns `pulled`; `roadmap next` re-reads log and claims and re-decides after any pull | tests "pull that brings a completion" (mutant: no re-decide on pull, killed) and "competing version" (mutant: no conflict resolve, killed) |
| MEDIUM-4 wording | execute-roadmap.md:123 ends the run on `claimed` only once no coordinator of this run is live | wiring test pin |
| LOW-5 style | claim loop is the recursive `claimRound`; no `let`, no mutated sets or arrays | existing race tests |
| LOW-6 stderr regex | `git push --porcelain`; refusal is a stdout line `^!.*rejected]` (covers `[remote rejected]`, locale-free) | race tests |
| LOW-7 solo notice | no notice for `no_remote` (JSON still carries it) | test "no remote" expects empty stderr |
| LOW-8 tests | fail record ends the claim; non-string owner row | two tests |
| DRY | `commitStateIfTracked` replaces both commit guards | claims tests |

Limit (documented): after a pull that brings a completion, the claim we wrote for that phase stays in our store (owner us) though the phase is not started; it is harmless (a completed phase is never offered) and ends with the next `release`.

Sibling-site queries (run in this tree with `grep -n` on the two files; `git grep -n` returned no hits for this ignored-path worktree):
- commit guard: `grep -n "isGitIgnored(cwd, '.planning/state')" get-shit-done/bin/gsd-tools.js` -> 1 site (the helper, :12024).
- push/stderr regex: `grep -n "REFUSED\|stderr)" get-shit-done/bin/phase-claims.js get-shit-done/bin/gsd-tools.js` -> none left in the claim path.
- push callers: `grep -n "pushClaim(" ...` -> takeClaims only (2 calls), both now covered by the upstream and commit rules.
- loop reassignment: `grep -n "let claims\|let result" get-shit-done/bin/gsd-tools.js` -> none in cmdRoadmapNext.

Decision A-j2vwmo text and threat model rows T12 to T14 updated. ui_qa_ran: false  # no rendered files.
