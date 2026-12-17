# Phase 64 threat model: remaining state writers on the store

Risk domains: auth, security (source: builtin, init plan-phase); PRODUCT-BRIEF.md "Risk Domains": Storage, Concurrency,
State-Management. Asset in every row: GSD project state in `<git common dir>/gsd-state.db` (state-store.js:88-98) and its
rendered views. No funds, personal data or legal position is at stake, so each row takes the cheapest control that
closes it (a transaction boundary or an allow-list), proven by a real-SQLite test with a named mutant in the plan row.

| id | abuse case | worst realistic outcome | control | where |
|---|---|---|---|---|
| TM-1 | Lost update: two processes read-modify-write one row (leases array, waivers, retry counters, checkpoint, ROADMAP template) | a lease, waiver or status silently vanishes; a gate passes or a phase re-runs | every read-modify-write of a row happens inside one `store.tx` (BEGIN IMMEDIATE, state-store.js:127); no read of the row before the transaction | 64-01 T2-T4, 64-02 T1-T2, 64-03 T1-T3 |
| TM-2 | Double grant: two `dispatch begin --role executor` on one phase both pass | two executors overwrite each other's files | the lease check and the lease write share one immediate transaction | 64-01 T3 |
| TM-3 | Id collision: two lanes allocate the same D-/A- id, phase number or finding id | renumbering, citations pointing at the wrong ruling | the next id is computed from store rows inside the writing transaction | 64-02 T1, 64-03 T3 |
| TM-4 | State/event split: the state row commits and its run event does not (or the reverse) | resume and budget read a state the log never saw | the event insert (`insertEvent(db, ...)`) runs on the same connection in the same transaction | 64-01 T2-T4, 64-02, 64-03 |
| TM-5 | Self-deadlock: a command opens a second connection for an event while its own immediate transaction is open | the command waits the 5 s busy timeout and fails; state change lost | inside a store callback only `insertEvent(db, ...)` is used; never `appendEvent(cwd, ...)` | 64-01 T2 |
| TM-6 | Gate bypass by synonym or forged status: "done"/"ok"/"passed" folded into completed, or a hand-edited VERIFICATION/SUMMARY status | UI QA and cross-phase gates skipped (roadmap-dispatch.js:272) | allow-listed status words only; the gate reads the verdict and plan outcome rows written by `phase verdict` / `plan complete`, never file frontmatter | 64-02 T3, 64-03 T1 |
| TM-7 | View drift: a writer edits STATE.md/ROADMAP.md outside the store, the next render discards it (63-R03) | status edits lost without an error | no `atomicWriteFileSync` of a view outside `renderViews`; grep test over the sources | 64-02, 64-04 |
| TM-8 | Silent empty default: a missing store or non-git directory reads as "no leases / no events / no waivers" | a gate passes with no evidence | store open failure is exit 1 with a JSON error naming the code; reads never fall back to `[]` | 64-01 T2 |
| TM-9 | Lossy cut-over: legacy JSON/JSONL files are not imported, or a re-run of migrate overwrites newer store rows with stale file contents | history and waivers lost, or regressed | `state migrate` imports each legacy file only when its row (or import marker) is absent (`ON CONFLICT DO NOTHING`) | 64-01 T2-T4, 64-03 T1-T3 |

Escapes recorded for these domains: PRD "Incident evidence" (wrong-place write, stale checkpoint, id collision, synonym
gate bypass) and `.tmp/state-files-incidents.md` sections 1-3, 6 and 8.
