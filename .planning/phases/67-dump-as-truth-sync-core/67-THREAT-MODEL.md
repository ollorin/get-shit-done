# Phase 67 threat model: dump-as-truth sync

Risk domains: auth, security (source: builtin, so every state-mutating path counts); the roadmap names storage.
Asset: the project state rows (phases, plans, decisions, events, STATE fields). Worst realistic outcome: a teammate's
rows silently lost or resurrected, or a store left half-imported. No funds, personal data or visitor-facing change, so
each row takes the cheapest control that closes it (decisions-protocol.md, Proportion). Escapes on record: 66-REVIEW
F-66-5 (a pulled dump was overwritten by the local store) and the PRD probe (union merge resurrects a deleted k2, keeps
a stale k3).

| id | abuse or failure case | control | proven by |
|---|---|---|---|
| T1 | Corrupt dump line (bad JSON, unknown table or column, same rev with two contents) | Import refuses with `file:line` (`DUMP_CORRUPT` / `DUMP_UNKNOWN_TABLE`) before any write; table and column names come from `sqlite_master` / `table_info`, never from the line | 67-01 rows "corrupt dump", "unknown column" |
| T2 | Torn dump (a plan row whose phase line is missing, or two milestones on one version) | Deferred FK check plus unique index inside the import transaction; refusal `DUMP_TORN file:line`, transaction rolled back | 67-01 row "torn dump" |
| T3 | Partial import (crash or throw half way) | The whole import is one IMMEDIATE transaction; the dump hash is recorded only in that transaction | 67-01 row "refusal writes nothing" |
| T4 | Writing on refusal (a refused import followed by a write that rewrites the dump from the stale store) | `tx` runs the import first and throws on refusal, so `writeDump` is never reached; the dump file bytes stay equal | 67-01 row "refusal writes nothing" |
| T5 | Two processes import the same changed dump at once | Hash re-read inside the IMMEDIATE transaction; the second sees the recorded hash and skips; import is idempotent anyway | 67-01 row "concurrent openers" |
| T6 | Older dump rolls a newer row back (old worktree, checkout of an old commit) | Import unions the store row with the dump lines; a line whose rev is in a newer version's `prev` is superseded (A-13) | 67-01 rows "worktree ages", "checkout old and back" |
| T7 | Deleted row resurrected by a union merge | No row of a dumped table is ever deleted; removal is a status (D-02, A-14) | 67-03 row "no delete"; 67-04 probe case |
| T8 | Same-row edits on two clones silently overwritten | Two heads = conflict: newer rev applied, the other kept in the dump and listed (A-10) | 67-01 row "two heads"; 67-04 conflict rows |
| T9 | Id collision merges two records under one id | Random time-ordered ids; a collision is two heads, so a reported conflict (A-11, A-15) | 67-02 and 67-04 id rows |
| T10 | A machine's lease or pid travels to a teammate and blocks them | Leases move to the local `local_kv` table, never dumped | 67-01 row "no local rows in dump" |
| T11 | Skewed clock picks the wrong winner of a true conflict | Accepted, no further control: both versions are kept and listed, never dropped | 67-04 resolve rows |
| T12 | Dump growth from the ancestor list (about 25 bytes per edit, A-13) | Accepted, no control | none |
