# 63-01 Summary: state migrate and state render

## Outcome
- `gsd-tools state migrate` imports STATE.md, ROADMAP.md, DECISIONS.jsonl, phase plans and VERIFICATION statuses into the store in one transaction. It is idempotent and refuses unparseable input with exit 1 before the store opens.
- `gsd-tools state render` writes STATE.md, ROADMAP.md and DECISIONS.md with a generated-marker first line.
- Criterion 5: on a copy of casino-mall `.planning`, migrate then render keeps all 77 phases, their checkbox states, and all 1788 decision ids. STATE.md and ROADMAP.md differ from the original by 0 lines below the marker. Evidence: `63-01-casino-mall-capture.txt`.
- Full `npm test`: 3432 pass, 0 fail (log `.tmp/63-01-full.log`, scratch and not committed).

## Commits
- `8dab0f6a` gsd-tools.js restored to main (free-run ports dropped), plus test fixture fixes (below).
- `b5dd3f65` schema v2 and `state migrate`, with `tests/store/state-migrate.test.js` (5 cases) and `package.json` wiring.
- `8f88b342` `state render`, render tests (4 cases), capture file.

## Net line change vs main (get-shit-done/bin + lib/store)
- `gsd-tools.js`: +351 / -1, all in the state section and the `state` dispatch. Roadmap and phase code is byte-identical to main.
- `gsd-tools.test.js`: fixture fixes only.
- `lib/store/index.js`: +198 (v2 migration). `lib/store/schema.sql`: +67 (v1 baseline, not on main).

## Test delta
- Task 1 found 7 failing subtests on the restored tree. None were in the gsd-tools ports. Causes:
  - `hooks/` was removed on main by `df96c0f8`, but `bin/install.test.js` still copied it and grepped it. The installer no longer copies it. The `hooks/` references were dropped.
  - Two STATE round-trip tests and one ROADMAP regression test read the live `.planning` files, which this branch rescoped. They now use inline fixtures. Assertions are unchanged.
- `tests/store/store.test.js`: `user_version` 1 becomes 2 (new schema entry).
- Added: `tests/store/state-migrate.test.js` (9 cases, temp git repos only).

## Deviations and open items
- The plan said to report the Task 1 failures without fixing them. The owner rule was to fix every failure, so I fixed them.
- Packaging gap: `lib/` is not in `package.json` `files`, and the installed layout does not contain `../../lib/store`. `state migrate` and `state render` require the store lazily, so other commands still load. In an installed copy the two new commands will fail. This needs an owner decision (ship `lib/store` under `get-shit-done/` or add `lib` to `files`) before Phase 64.
- Interpretations of the plan: milestone detection ignores phase headings; metrics rows come only from the first table of `## Performance Metrics`.
- `state render` is not yet called by any state writer; that is plan 63-02.

## Self-Check: PASSED
- Full `npm test` green on the final tree (3432 pass, 0 fail).
- Capture comparisons all empty or equal (see the capture file).
- Migrate refusals exit 1 and write nothing (tested).
