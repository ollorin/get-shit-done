# 64-03 Summary

Phase verdicts, plan outcomes, phase and plan checkpoints, the decision ledger and review finding ids are store rows, each written with its event in one transaction.

- `phase verdict`, `plan complete`, `plan checkpoint`, `finding next` added; `phase checkpoint` writes kv `checkpoint:<phaseKey>` (output drops `path`).
- Readers on rows: readPhaseVerification (status), evidence Self-Check, `verify summary`, update-plan-progress, phaseTruth form_debt, resume brief, check-staleness (checkpoint paths), phase complete lifecycle, roadmap next hasCheckpoint, evidence ledger.
- decisions.js reads/writes the decisions table (ids allocated in the writing tx, DECISIONS.md rewritten in the same tx); `--file`, repair, lock, corrupt-file exit deleted; DECISIONS.jsonl read only by `state migrate` (parseLedger), `ON CONFLICT DO NOTHING`.
- `state migrate` imports legacy VERIFICATION status/form_debt, SUMMARY Self-Check, CHECKPOINT.json, TASK-CHECKPOINT files (counts.outcomes).

Commits: 5f726a80 (T1), b0f6bc42 (T2), d5f39393 (T3), bcac275d (T4), plus two test-count fixups.

Net lines vs plan base b171a29a: get-shit-done/bin code only -3; bin with tests -95; bin plus tests/ +105 (new real-SQLite tests, fixture helpers).

Deviations: test hook `migrateBeforeWriter` now imports the fixture before every store-reading command (phase-gate, summary, roadmap, gate pre-pr), not only writers; `phase verdict` accepts a phase known by directory or row. Per-row mutant captures and A- rows skipped on the coordinator's instruction.

Open: get-shit-done/presets/base/scripts (run-selected-specs.mjs, lib/review-record.mjs) still read `.planning/DECISIONS.jsonl`; outside this plan's files.

Full `npm test`: 3409 tests, 3409 pass, 0 fail, 0 skipped.

## Self-Check: PASSED
