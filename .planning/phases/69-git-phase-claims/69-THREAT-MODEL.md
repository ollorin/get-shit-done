# Phase 69 threat model: git phase claims

Risk domains: auth, security (source: builtin, so every state-mutating path counts); the roadmap names storage.
Asset: who builds which phase (kv rows `claim:<phase>`, A-e1wrh2) and the shared branch the claim commit is pushed
to. Worst realistic outcome: two people build the same phase (wasted work, a merge of two implementations), or a run
stalls on an unreachable remote. No funds, personal data (the owner email is already in every commit, PRD NFR) or
visitor-facing change, so each row takes the cheapest control (decisions-protocol.md, Proportion). Escape on record:
the PRD merge-rule probe (union merge keeps both lines; the greater rev wins on import, which is the LATER claim).

| id | abuse or failure case | control | proven by |
|---|---|---|---|
| T1 | Race: two clones claim one phase, both commit; import's "greater rev wins" would hand it to the later claimer | First push wins (A-j2vwmo): after a rejected push the loser reads the owner from `git show @{u}:.planning/state/kv.jsonl`, never from its own merged store, resolves the kv conflict to the upstream rev and does not log `phase_start` | 69-02 row "race" with mutant "owner read from store" |
| T2 | Loser starts anyway (events logged before the claim settles) | `phase_start` is appended only after `takeClaims` returns, and only for phases not `lost` | 69-02 row "race" (loser events) |
| T3 | Phase claimed by another returned as startable (probe or start) | `dispatch.next` drops a phase whose `claimed` owner is not the caller before the ready list; the answer lists it with its owner | 69-01 dispatcher rows |
| T4 | Network hang blocks the run or the store | Every push/pull has a deadline (`DEADLINE_MS`, injectable), `GIT_TERMINAL_PROMPT=0`; no git network call runs inside `store.tx` | 69-02 row "timeout" |
| T5 | Unreachable remote retried in a loop | One push, at most one pull and one second push per command; any failure maps to `local` with one stderr line | 69-02 rows "unreachable", "no remote" |
| T6 | Pull leaves the repo mid-merge (conflict outside state files) | A failed pull runs `git merge --abort`; claim reported local | 69-02 row "pull conflict" |
| T7 | Stale claim blocks everyone forever | `roadmap release <phase>` runnable by anyone; claim ends on `complete`, `park`, `fail` in `roadmap record` | 69-01 release and end rows |
| T8 | Release hides who freed it | Release requires `git config user.email` (refusal otherwise, no synthetic id); writes `released_by` into the row and a `claim_released` event | 69-01 release row |
| T9 | Claim push publishes the caller's other unpushed commits on that branch | Accepted, no control: A-12 pushes the branch; the run branch is the caller's own | none |
| T10 | Anyone with push access releases or steals a claim | Accepted, no control: git access control is the only access control (PRD NFR Abuse); the release is recorded | none |
| T11 | Claim with no git user.email (no owner) | No claim is taken, reported once (A-j2vwmo); the run behaves as before | 69-01 row "no email" |
| T12 | Run branch has a remote but no upstream: the claim stays local and two people never see each other's claims | `pushClaim` pushes `git push -u <remote> HEAD` (the one remote, else origin); a refused first push fetches, sets the upstream and returns `rejected` so the pull path runs | 69-03 test "run branch with no upstream" |
| T13 | Claim commit skipped or failed (`commit_docs` false, hook failure) yet the claim is reported `pushed` | `takeClaims` returns `local` with the commit reason before any push | 69-03 test "commit was skipped" |
| T14 | A pull brings a completion, or a competing version of our claim row, after the start was decided | `takeClaims` keeps ours for every key not lost (resolves the row conflict to our version, rewrites a replaced row) and returns `pulled`; `roadmap next` re-reads log and claims and re-decides | 69-03 tests "pull that brings a completion" and "competing version" |
| T15 | Upstream dump holds several versions of one claim row (a merge committed without GSD keeps both sides, `merge=union`), so the first line read is a superseded one and the loser sees the phase as free | `upstreamOwner` picks the head with `newestVersion` (state-store.js, the import's `resolveKey` rule: drop revs named in a `prev`, greatest rev wins) | 69-04 test "superseded claim line first" (mutant: first-line read fails it) |
