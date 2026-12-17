# 64 command review (criterion 2)

Commands enumerated from the `case` router of `get-shit-done/bin/gsd-tools.js` and its subcommand tests at HEAD, the `FLAGS` table of `get-shit-done/bin/decisions.js`, and the same files at `main` for the deleted ones.
Verdicts: ported (writes or reads the store), deleted (removed), stays-file (a file by owner decision or because it is no project state).

| command | verdict | reason |
|---|---|---|
| state get, state-snapshot | ported | read the stored STATE view and fields (`withStore`) |
| state patch, update, advance-plan, record-metric, update-progress, add-decision, add-blocker, resolve-blocker, record-session | ported | `withStateWrite`: field rows, event and rendered STATE.md in one transaction (63) |
| state migrate | ported | the only importer of STATE.md, ROADMAP.md, DECISIONS.jsonl, EXECUTION_LOG.md, DEFERRED.json, execution-state.json, CHECKPOINT files and VERIFICATION/SUMMARY outcomes; run on init, after authoring and by `project upgrade` |
| state render | ported | `renderViews` is the only writer of STATE.md and ROADMAP.md |
| roadmap get-phase, analyze, list, next, status, parse, dag, validate | ported | read the stored ROADMAP template and phase/plan rows |
| roadmap update-plan-progress | ported | edits the stored template and plan rows in one transaction (S-5) |
| roadmap record | ported | `roadmap-dispatch` result row plus event in one transaction; status synonyms refused (ALIAS_STATUS deleted) |
| phase add, insert, remove | ported | `withStateWrite`; ids read from every `phases` row inside the transaction |
| phase complete | ported | `withStateWrite`; reads the stored verdict, not a VERIFICATION.md status line |
| phase next-decimal, size, split-recommend, limits, check, inject-context | ported | read phase rows; no state write |
| phase checkpoint, cleanup-checkpoints | ported | kv `checkpoint:<phaseKey>` row with its event (64-03); the file is gone |
| phase verdict (64-03) | ported | verifier verdict and verified commit as a row plus event |
| phase archive | stays-file | moves phase directories on disk; holds no state |
| plan complete (64-03) | ported | executor self-check result and commit as `plan-outcome:<planId>` plus event |
| plan checkpoint (64-03) | ported | kv `task-checkpoint:<planId>` replaces TASK-CHECKPOINT.json |
| plan overlap, rebase-check, claims check | stays-file | read plan files and `.tmp/phase-file-claims.md` (criterion 6: claims stay a file) |
| finding next (64-03) | ported | review finding ids allocated by the store |
| milestone complete | ported | `withStateWrite`; archives and MILESTONES.md stay files (S-5) |
| milestone summarize, archive-phases | stays-file | write milestone archive documents and move phase directories |
| requirements mark-complete | stays-file | edits REQUIREMENTS.md, a product document, not run state |
| decisions add, map, answer, list, gate, check-plan, reworks, close, digest, render, amend, supersede, validate | ported | decisions table, ids allocated in the writing transaction, DECISIONS.md regenerated as a view in the same transaction (64-03); amend covers A- and D- rows |
| decisions repair | deleted | the file corruption it repaired cannot occur in a table; `--file` and the lock also deleted |
| execution-log event, append, history, current, last-complete, stats | ported | `run_events` rows (S-2); EXECUTION_LOG.md read only by `state migrate` |
| failure log-failure, completion log | ported | write through `appendEvent` into `run_events` |
| failure test-retry, classify, backoff, completion create, parse, handle | stays-file | pure computation; no state read or written |
| gate pre-pr | ported | its pass event goes to `run_events`; git status no longer excludes EXECUTION_LOG.md |
| dispatch begin, end, reap-dead | ported | kv `leases` with the event in one transaction (S-1) |
| deferred add, list | ported | kv `waivers:<phaseKey>` plus `waiver_added` event (S-1) |
| execution-state record-failure, record-success, get | ported | kv `execution-state` plus event (S-1) |
| resilience check-staleness, resume-brief | ported | read checkpoint rows (64-03) |
| resilience parse-death | stays-file | pure text parse |
| routing classify-failure, escalation-decision | ported | model escalation kept; its `task_outcome` events go to `run_events` |
| token-usage record, savings report, dashboard | deleted | owner decision 2026-12-17 (criterion 5) and S-3: `token-usage-ledger.js`, `savings-report.js`, `dashboard-server.js`, `.planning/routing-ledger.json` removed |
| analytics report | ported | reads `getHistory` over `run_events` |
| owner-gate request, status, approve, reject | stays-file | OWNER-GATES.json stays a file (criterion 6) |
| config-set, config get | stays-file | config.json stays a file (criterion 6) |
| token init, reserve, record, report, reset; alerts | stays-file | `.planning/token_budget.json` budget monitor is session scratch with no concurrent-writer evidence (criterion 6 names only the files listed there); not a state view |
| todo complete, list-todos | stays-file | todo files under `.planning/todos/`; the STATE todo-count prose is deleted (64-04) |
| verify phase-gate, phase-completeness, summary, artifacts | ported | read the stored verdict and outcomes instead of status text in VERIFICATION.md and SUMMARY.md |
| progress, history-digest, summary-extract, scaffold, template fill | stays-file | read or create prose documents; no state write |

## Counts (criterion 7)

`git diff --numstat main -- get-shit-done/bin ':!get-shit-done/bin/*.test.js'`: +1603 -2439, net -836 (code only).
`git diff --numstat main -- get-shit-done/bin`: +2057 -4326, net -2269 (with the bin tests).
`grep -c -E "atomicWriteFileSync\((statePath|roadmapPath)" get-shit-done/bin/gsd-tools.js`: 0.
