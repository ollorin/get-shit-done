# 69-FIX2 (pass-2: HIGH-9, LOW-10, LOW-11)

- HIGH-9: `upstreamOwner` reads the key's lines through `newestVersion` (state-store.js, a thin export over `resolveKey`; no copy of the rule). Test "superseded claim line first"; mutant (first line read) fails it. T15 added.
- LOW-10: `pushClaim` returns `base_branch` when HEAD equals the base branch (`resolveBaseBranch`, passed as `baseBranch`; main/master when none), after the no-remote check; `settle` reports local with one notice. Test "HEAD on the base branch". The remote fixture pins `git.base_branch: trunk` so existing remote tests stay on a run branch.
- LOW-11: `keepClaim` never rewrites a row ended with reason `complete` (resolves a conflict to the ended version) and `takeClaims` settles it `lost`, owner null. The completion test now asserts lost/null, remote owner null.

Sibling sweeps (git grep -n):
- `git grep -n "find(.*claimKey\|\.find((x) => x && x.key" -- get-shit-done/bin`: one first-match read of a claim key (upstreamOwner), fixed.
- `git grep -n "pushClaim(\|'push'" -- get-shit-done/bin/phase-claims.js`: the three push sites (pushClaim, pushNewBranch via it) are all behind the base-branch check.
- `git grep -n "keepClaim\|writeClaim(" -- get-shit-done/bin`: keepClaim is the only rewrite after a pull; takeClaims' first write precedes the commit and is not a pull rewrite.
- `git grep -n "resolveKey\|newestVersion" -- get-shit-done/bin` (       0 lines): the head rule has one owner.
