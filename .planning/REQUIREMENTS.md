# Requirements: v1.17.0 Multi-User Project State

**Defined:** 2026-12-18
**Source PRD:** `.planning/prds/pending/multi-user-project-state.md`
**Core Value:** Claude learns to make autonomous decisions based on the user's reasoning patterns, only stopping for actions that are irreversible, external, or cost money — dramatically reducing interaction overhead while preserving safety.

## v1 Requirements

MILE-49 through MILE-56 map 1:1 to the PRD's US-1 through US-8 (MILE-42..48 belong to v1.16.0). The Phase column is the sole traceability owner.

- [x] **MILE-49** (US-1): A person who pulls a teammate's work has their store take in the changed dump automatically before the next command reads or writes; the dump is the source of truth and an empty store over a dump auto-imports.
- [x] **MILE-50** (US-2): State files merge with `merge=union` without conflict markers and import keeps one correct version per row via `rev`/`prev`; removal is a status, so no row is lost, duplicated or resurrected.
- [x] **MILE-51** (US-3): A same-row conflict is applied (newer wins), kept, listed with both values and a resolve command, and never blocks a command or unattended run.
- [x] **MILE-52** (US-4): Events, decisions and other rows get ids that cannot collide across clones; existing numbered ids stay valid.
- [x] **MILE-53** (US-5): Leases and worktree rows stay on the machine and never appear in the dump.
- [x] **MILE-54** (US-7): `roadmap next` answers in about a second on a 60-phase project with git process count independent of phase count.
- [x] **MILE-55** (US-8): `roadmap next` writes nothing; the runner starts a phase through one explicit, idempotent start form.
- [x] **MILE-56** (US-6): Starting a phase claims it through git so two people never build the same phase; claims are released on completion or by an explicit command.

## Out of Scope

| Feature | Reason |
|---------|--------|
| Shared database server, sync daemon, custom merge driver | Owner rule: no server, git is the transport |
| Field-level merge, Lamport/vector clocks, tombstones | Whole-row conflicts are rare and reported |
| Renumbering existing D-/A-/R- ids | Would break committed cites (A-11) |
| Claim expiry by time, conflict view in STATE.md | Deferred past MVP |

## Traceability

| Requirement | PRD Story | Phase | Status |
|-------------|-----------|-------|--------|
| MILE-49 | US-1 | Phase 67 | Complete |
| MILE-50 | US-2 | Phase 67 | Complete |
| MILE-51 | US-3 | Phase 67 | Complete |
| MILE-52 | US-4 | Phase 67 | Complete |
| MILE-53 | US-5 | Phase 67 | Complete |
| MILE-54 | US-7 | Phase 68 | Complete |
| MILE-55 | US-8 | Phase 68 | Complete |
| MILE-56 | US-6 | Phase 69 | Complete |

**Coverage:** 8 requirements, 8 mapped, 0 unmapped; PRD stories covered 8/8.

---
*Requirements defined: 2026-12-18*
