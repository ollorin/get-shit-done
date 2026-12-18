---
requirements-completed: [MILE-56]
---
# Plan 69-01 summary: local phase claims

Commits (branch feature/multi-user-project-state):
- 9ba4005a feat(69-01): dispatcher skips phases claimed by others
- 5cd9a245 feat(69-01): local phase claim on roadmap next --start
- 2314c9c6 feat(69-01): claim ends on record, roadmap release

## What changed
- `roadmap-dispatch.js` `next`: optional `claimed` Map; a claimed phase is not ready, the answer carries `claimed: [{phase, owner}]`, and a claimed-but-ready phase yields `nothing_ready` (its dependents wait, no deadlock).
- `phase-claims.js` (new, 76 lines): `claimKey`, `readClaims`, `writeClaim`, `endClaim`, `gitUserEmail`, `commitState`; git calls carry `DEADLINE_MS` and `GIT_TERMINAL_PROMPT=0`.
- `gsd-tools.js`: `cmdRoadmapNext` reads claims once, claims the `phase_start` phases on `--start` (one store tx, then one state commit), reports `claim` with reason `committed | commit_skipped | nothing_to_commit | commit_failed | no_git_user_email`. `cmdRoadmapRecord` ends the claim on `complete | park | fail` in the same tx. `roadmap release <phase>` frees a claim, writes a `claim_released` event naming owner and releaser, commits; never pushes.
- `tests/store/claims.test.js` (new, 10 CLI tests, temp git repos, no remote), added to `package.json` `test`.

## Evidence
- `node --test tests/store/claims.test.js`: 10 pass, 0 fail.
- Consumers (`roadmap-cli`, `dispatcher-dry-run`, `roadmap-truth`, `fix-round-6`, `fix-round-16`, `roadmap-dispatch`): 115 pass, 0 fail.
- `npm test`: 3515 pass, 0 fail, exit 0 (`.tmp/69-01-full.log`, local only).
- Mutants (11, one of them combining the repeat and owner filters because either alone is equivalent): all KILLED with a named red test. Capture: `.planning/phases/69-git-phase-claims/captures/69-01-mutants.txt`.
- Sweep of `--start` callers: `git grep -n "'--start'" -- tests` (tests/dispatcher-dry-run, fix-round-6, fix-round-16, roadmap-truth); all green.

## Deviations from the plan text
- Plan example "phase 2 offered while 1 is claimed" is impossible (2 depends on 1); the tests use phase 3.
- `commit_docs` is a top-level config key, not `planning.commit_docs`; tests use `{ commit_docs: false }`.
- Test command is `node --test <file>`, not the profile's `test_file`.
- Red-before-fix was not run as a separate capture: the claims test imports `phase-claims.js`, so a pre-fix run is an import error, which does not count as a red. The mutant kills are the falsifiability evidence.

## Known gap
- `readClaims` treats a JSON row whose `owner` is not a string as no claim; no test pins that branch (not in the acceptance rows).

## Self-Check: PASSED
