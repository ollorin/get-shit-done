# Phase 63 context: Store-backed state with migrate and render

Goal: `gsd-tools state migrate` converts a project; every `gsd-tools state *` command reads/writes the store with its previous (main) output contract and re-renders STATE.md as a generated view after each write.
Requirements: MILE-42, MILE-43, MILE-44. Success criteria: .planning/ROADMAP.md Phase 63 (1-5). Phase 64 work (roadmap *, phase add|insert|remove|complete, roadmap-dispatch, decisions CLI, execution log, checkpoints, leases, token usage) is NOT pulled forward.

## Hard constraints for every plan (verbatim from ROADMAP.md)
- `lib/store/` holds `index.js` and `schema.sql` only; a store helper exists only when two or more commands call it.
- The command surface stays `gsd-tools`; no second CLI, no DAO layer, no classes, no error hierarchies.
- A ported command keeps its CLI arguments and its JSON output shape (workflows parse it); its markdown-patching code is deleted in the same commit.
- Tests of removed markdown behaviour are deleted or rewritten against the store, never skipped; every plan ends with the full `npm test` green.

## Owner rules
- Light process; no THREAT-MODEL/VERDICT files; short docs; no over-engineering. SQL inline in cmd* functions; no classes/DAOs; prefer deleting code. Report net line change of get-shit-done/bin + lib/store vs main in the phase SUMMARY.
- Baseline store (lib/store/index.js, schema.sql v1, tests/store/store.test.js) is reviewed; schema changes only as a new append-only MIGRATIONS entry. resolveStorePath throws NOT_A_GIT_REPO outside git: tests need a `git init` fixture.
- Free-run ports (d05abe11, 63dc3b30, de49ceed) are unreviewed/poor: they changed `state get/load` output shape, lost advance-plan's phase-closing logic, exit 0 on errors, call openStore outside try. Rework `state *` against main's CLI/JSON contract (`git show main:get-shit-done/bin/gsd-tools.js` and main's tests). roadmap/phase ports belong to Phase 64: in 63 revert them to main's behaviour if simplest.
- Baseline: full `npm test` has 85 failing subtests. Phase 63 ends fully green; tests use temp dirs, never the repo's real .planning.
- Criterion 5: `state migrate` + `state render` on a COPY of /Users/ollorin/casino-mall/.planning inside a temp git repo; never touch the original.
- Commits plan-tagged (`feat(63-01): ...`), own paths only, no push.
