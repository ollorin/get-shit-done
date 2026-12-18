---
requirements-completed: [MILE-52]
phase: 67-dump-as-truth-sync-core
plan: 02
ui_qa_ran: false # CLI ledger, no rendered files
---

# 67-02 SUMMARY: random decision ids, numbered ids stay valid

## Result

- New D-, A- and R- ids are the prefix plus a random `[a-z]\d[a-z0-9]{4}` suffix (`nextId`, `decisions.js`). Locally held ids are redrawn. Not max+1.
- One owner of the suffix: `ID_SUFFIX = (?:\d+|[a-z]\d[a-z0-9]{4})` in `get-shit-done/bin/decisions.js:44`, imported by `review-gate.js:11` (`RULING_ID`, `:64` assumption owners). `review-record.mjs:21` carries its own copy, pinned by a test, because the preset script cannot import `decisions.js`.
- `CITE_RE` (`decisions.js:45`) and `validate` (`:89`) use the same suffix, so numbered and new ids both pass validate, list, check-plan and gate.
- Ruling applied: numbered suffix is `\d+` (one-digit numbered ids accepted).

## Sweep (plan-time class query, re-run at execution)

`git grep -n -E '[DAR]-(\(\?:)?\\{1,2}d' -- '*.js' '*.mjs' '*.cjs' ':!*.test.js' ':!*.test.mjs'`
→ only `get-shit-done/presets/base/scripts/lib/review-record.mjs:21`, the new-shape scope pattern. No literal numeric id pattern is left in product code.

## Tests

- `node --test get-shit-done/bin/decisions.test.js tests/review-gate.test.js get-shit-done/bin/preset-affected.test.js`: 175 pass, 0 fail.
- Numeric-pinned tests updated to take the returned id: rework (`answer`), reworks list, add, six concurrent adds, empty ledger, owner-answer, render, amend and supersede.
- Mutants: 8 of 8 red, see `captures/67-02-mutants.txt`.
- `npm test` not run (coordinator scope: affected files only). Stack lint/typecheck commands not run: `.planning/STACK-PROFILE.md` is absent from this worktree.

## Deviations

- Product diff is +18/-9 in `decisions.js` (budget ~+12/-6), +4/-3 `review-gate.js`, +2/-2 `review-record.mjs`.
- Test-only: `preset-affected.test.js` gained a scope test; `review-gate.test.js` gained an owner test.

## Self-Check: PASSED
