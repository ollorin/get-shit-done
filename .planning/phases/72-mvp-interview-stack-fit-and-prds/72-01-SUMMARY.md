# 72-01 Summary: MVP catalogue, intake CLI and new-project MVP branch

## Commits
- `052521af` feat(72-01): MVP catalogue and intake module (catalogue, `bin/mvp-intake.js`, 36 unit tests, package.json entry)
- `7f07a88e` feat(72-01): gsd-tools mvp subcommand (`case 'mvp'` in gsd-tools.js, 5 CLI tests)
- `fcf0a509` feat(72-01): new-project MVP interview, stack fit and PRDs (new-project.md 1, 3, 4.5, 5.6, new 5.7, 9; prd-v2 step 6; stack-profile template; 3 shipped-text tests)

## Test runs (`node --test get-shit-done/bin/mvp-intake.test.js`)
- Task 1: red 0/36 (stub module, `captures/72-01-task1-red.txt`), green 36/36 (`-green.txt`)
- Task 2: red 36 pass / 5 fail before the `mvp` case was wired (`-task2-red.txt`), green 41/41 (`-task2-green.txt`)
- Task 3: red 41 pass / 3 fail (`-task3-red.txt`), green 44/44 (`-task3-green.txt`)
- `node --test get-shit-done/bin/project-pack.test.js`: 7/7
- `node --test scripts/agnostic-lint.test.js`: 30/30; `node --test tests/reference-sweep.test.js`: 5/5
- `node scripts/agnostic-lint.js check`: rc 0. Mutant (a `payments` line appended to new-project.md): rc 1, file restored by byte check (`captures/72-01-task3-agnostic-mutant.txt`, `-restored.txt`)
- `gsd-tools verify form 72 --plans-only`: passed

## Deviations and decisions
- Catalogue `platforms.options` is a map from each value to the platforms it stands for (`both` → `["web","mobile"]`), so the module needs no question-id or stack literal. `stores_user_data` is an inferred id, not in `defaulted`.
- A fit with an unknown need prefix exits 2 (`errors` key); a fit with no covering stack exits 1 with `owner_question`. With several uncovered platforms, the owner question names the first.
- Test command: the plan's `node --test` is used. The profile's `node scripts/run-tests.js` does not exist in this repo.
- The workflow prose (Task 3) is checked by shipped-text tests and the lint only. No live new-project run was done.

## Open
- Mutant runs named in the acceptance rows (about 14, e.g. "trim check removed", "unknown-key check removed", "order not preferred", "reversibility emitted as costly", "5.7 deleted") were not executed. This is the reason the self-check below does not pass.

## Self-Check: NOT PASSED
Tests, lint, style and form checks pass on the commits above. The planned mutant proof for the acceptance rows is not done (see Open).
