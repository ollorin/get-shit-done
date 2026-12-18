<!-- stage: complete -->
<!-- approval: assumed 2026-12-18 -->

# PRD: multi-user-project-state

**Created:** 2026-12-18
**Status:** pending
**Concept:** Let two or more people work on one GSD project through ordinary git (pull, merge, push) without losing or duplicating project state, with no server: the committed dump becomes the source of truth and the per-clone store a cache, dump files merge as a union and are collapsed per row at import, ids are unique across clones, machine-local rows stay out of the dump, and phases are claimed through git. Also: `roadmap next` answers in about a second on large projects and a read-only probe writes nothing.
**Inputs:** draft `.planning/prd-drafts/multi-user-project-state.md` (owner approved the direction 2026-12-18) | brief: .planning/PRODUCT-BRIEF.md, .planning/PROJECT.md | siblings indexed: 1

**Design rule from the owner:** no over-engineering, simple and elegant; no server; git is the transport.

---

## Problem Statement

**Target user:** two or more people (each with their own clone and their own unattended GSD runs) working on one GSD project, and the solo owner whose runs touch the same project from two machines.

**Problem:** v1.16.0 keeps one SQLite store per clone in the git common dir (`state-store.js` `resolveStorePath`) and writes a sorted JSONL dump `.planning/state/*.jsonl` on every write (`state-store.js` `tx` → `writeDump`). The dump is written from the store and read back only into an empty store (`gsd-tools.js` `migrateState` → `restoreFromDump`; `state-store.js` `refuseEmptyOverDump`). Across clones this loses and collides data:

1. A pulled dump is never imported into a store that already has rows; the next local write rewrites the dump from the local store and silently drops the other person's rows (66-REVIEW F-66-5, probe `merge.sh`).
2. The documented conflict resolution, `state render`, rewrites the dump from the local store and drops the other side; today it is only correct between lanes of one clone (`get-shit-done/references/resilience.md:136`).
3. Ids collide: `run_events.id` and `state_items.id` are integer primary keys (`state-store.js` MIGRATIONS v1, v2); D-/A-/R- ids are "max + 1" of the local ledger (`decisions.js` `nextId`).
4. Leases are one `kv` row `leases` in the dumped store (`dispatch-lease.js` `readLeases`/`writeLeases`), so a lease of one machine travels to another; claims of phases do not travel at all, so two people can start the same phase.

Also found in the v1.16.0 rollout: `roadmap next` took about 2.5 minutes on a 61-phase project because completion truth runs `git log HEAD -F --grep <phase>-` once per phase (`review-gate.js` `readLog`, reached through `gsd-tools.js` `makeTruthFn` → `phaseTruth`); and `roadmap next` writes the store even when the caller only looks (`gsd-tools.js` `cmdRoadmapNext`: `closedPhaseKeys(cwd, true)` may log `gate_baseline`; `appendEvent` logs `phase_start`).

**Current solutions:** one person per project, or hand-merging the JSONL files and restoring them into a fresh store with `state migrate` (resilience.md:136).

**Gap:** a merge of two people's work must keep every row of both sides, never resurrect a deleted row, never collide on an id, and say plainly when both sides changed the same row.

---

## Goals

1. After two people pull each other's work in either order, both clones show the same state, and it holds every row either side wrote.
2. A merge never silently drops, duplicates or resurrects a row; a real same-row conflict is reported with both values and a fix command.
3. Two people never start the same phase without one of them being told.
4. The solo, one-clone workflow keeps working with no new step and no new setting.
5. `roadmap next` answers in about a second on a 60-phase project and writes nothing when the caller only looks.
6. Net code change is small: the empty-store refusal and the dump-restore path of `state migrate` are replaced, not wrapped.

---

## Non-Goals

- A shared database server (Postgres or similar), a sync daemon or real-time sync (owner rule; draft Out of scope).
- A custom git merge driver: the built-in `merge=union` attribute needs no setup per clone (draft point 2).
- Field-level merge inside one row, Lamport or vector clocks (git-bug's design): rows are small and whole-row conflicts are rare.
- Sharing authored documents differently: PLAN, SUMMARY, VERIFICATION, REVIEW and PRDs stay ordinary git files (sqlite-project-state A-03).
- Renumbering existing D-/A-/R- ids or rewriting cites in committed files (A-11).
- Permissions or roles between people: anyone with push access may claim, release or resolve.
- Changing the store location, WAL discipline or schema-migration mechanism of v1.16.0 (sqlite-project-state A-01, Tech Candidates).

---

## Success Metrics

| Metric | Target or direction | Measured from |
|---|---|---|
| Rows lost or resurrected after two clones push and pull in both orders | 0; both stores and dumps byte-identical | two-clone convergence test log (US-1, US-2) |
| Id collisions across clones in that scenario | 0 | same test: distinct keys per table |
| Same-row conflicts reported vs created in the conflict test | all created conflicts reported, none silent | conflict test output (US-3) |
| `roadmap next` wall time on a 60-phase fixture with history | about 1 s; git processes spawned do not grow with the number of phases | timing and spawn count in the speed test (US-7) |
| Store and dump writes by a read-only `roadmap next` | 0 | dump bytes and row counts before and after (US-8) |

---

## Relationship to Adjacent PRDs

| PRD | Direction | What crosses the boundary |
|---|---|---|
| sqlite-project-state (done, v1.16.0) | needs | Owns the store, its location (A-01), the dump format and the command surface. This PRD changes who is authoritative (A-08 extends A-01/A-04) and the import rule; it keeps the schema-migration mechanism, WAL discipline and generated views (A-02). The one-clone scope stated by 66-REVIEW F-66-5 and resilience.md:136 is replaced. |

---

## User Stories

- **US-1** As a person who pulls a teammate's work, I want my store to take in the pulled dump automatically before my next GSD command reads or writes, so that I never overwrite their rows.
- **US-2** As a person merging branches, I want state files to merge without conflict markers and the import to keep one correct version of each row, so that no row is lost, duplicated or brought back after deletion.
- **US-3** As a person whose teammate changed the same row, I want to see both values and one command to choose, so that the conflict is never resolved silently and my unattended run still continues.
- **US-4** As anyone creating events, decisions or other rows, I want ids that cannot collide with another clone's, so that merges never merge two different records under one id.
- **US-5** As a person running agents, I want leases and worktree rows to stay on my machine, so that my local locks never block or confuse a teammate.
- **US-6** As one of several people running roadmaps, I want starting a phase to claim it through git, so that two of us never build the same phase.
- **US-7** As the owner of a large project, I want `roadmap next` to answer in about a second, so that the roadmap loop does not stall for minutes per step.
- **US-8** As anyone inspecting the next action, I want `roadmap next` to write nothing unless I start the phase, so that a look never dirties the tree or logs a false start.

---

## Acceptance Criteria

### US-1 Dump is the source of truth, store is a cache (A-08)
- [ ] Every store open compares the dump in the working tree with what this store last wrote or imported; when it differs (pull, merge, checkout, rebase) the dump is imported in the same transaction, before the command's own read or write.
- [ ] An unchanged dump adds no measurable work beyond reading and hashing it (under 20 ms on a dump of 10,000 rows).
- [ ] An empty store over a non-empty dump imports it automatically; the `STORE_EMPTY` refusal and the separate dump-restore branch of `state migrate` are removed (`state migrate` keeps the one-time markdown import).
- [ ] Each worktree of one clone may hold an older dump; importing it never rolls a newer store row back (the merge rule of US-2 is idempotent and order-independent).
- [ ] A corrupt line, an unknown table or column, or a torn reference refuses the import with the file and line, writes nothing and leaves the dump untouched (today's `DUMP_CORRUPT` / `DUMP_TORN` behaviour kept).
- [ ] Existing v1.16.0 projects upgrade by a numbered store migration with no manual step; the first open after upgrade rewrites the dump once in the new form.

**API tests:** pull a teammate's dump then write locally (their rows kept); checkout an older commit and back; two worktrees with different dump ages; corrupt dump refused; empty store auto-import; upgrade from a v1.16.0 store and dump.

### US-2 Union merge collapsed per row (A-09)
- [ ] `.planning/.gitattributes` (written by `ensureGitFiles`) marks `state/*.jsonl` as `merge=union`, so a merge, rebase or cherry-pick of state files never stops on conflict markers.
- [ ] Append-only tables (events, decisions) are a plain union: rows have random ids, import keeps every distinct row, nothing is collapsed.
- [ ] Every mutable row (phases, plans, milestones, state items, kv) carries `rev` (a random id of this version) and `prev` (the last 100 replaced revs; a version older than that reads as a second head, a reported conflict). Import collapses lines with the same key by this chain: a line whose `rev` is another line's `prev` is superseded; one remaining head is the row; two or more heads are a US-3 conflict. No clock and no merge base decide a one-sided change.
- [ ] No row is ever deleted from a dumped table: removing a phase, plan, todo or decision sets its status (`removed`, `done`) as a normal change, so a merge has no deletion to lose or resurrect and there are no tombstones.
- [ ] Line order in the merged file does not matter (git warns union leaves lines "in random order"); the next write rewrites the dump sorted.
- [ ] Two clones each add decisions, events and phase or plan status changes, then push and pull in both orders: after both pulls both stores and both dumps are identical and contain every row.

**API tests:** the probe case below (edit on one side, delete plus adjacent edit on the other); both orders of pull; rebase instead of merge; a merge committed without running GSD, then imported by a third clone.

### US-3 Conflict report (A-10)
- [ ] A row with two heads (changed or removed on both sides) is a conflict: the newer version is applied, the other is kept, and nothing is dropped.
- [ ] Every command that imported a conflict prints one line naming the conflict count and the command that lists them; the listing shows table, key, both values, who and when, and a one-line resolve command per conflict.
- [ ] Resolving writes the chosen value as a normal change, so it merges to teammates like any other row.
- [ ] Conflicts never block a command or an unattended run; the roadmap runner reports open conflicts at its end.
- [ ] Two clones that each add a phase with the same number and different content get a reported conflict, never a silent overwrite.
- [ ] Empty state: with no conflicts the listing says so and exits 0.

**API tests:** both sides edit one phase status; edit vs remove; resolve each way and re-pull on the other clone; empty listing.

### US-4 Clone-unique ids (A-11)
- [ ] Run events and every other row keyed by a store-allocated number get a random, time-ordered id; existing integer ids are kept as they are by the upgrade.
- [ ] New D-, A- and R- ids carry a short random suffix instead of a sequence number; existing numbered ids stay valid in every command and cite check (`decisions list`, `check-plan`, `gate`).
- [ ] A suffix collision with an existing local id is retried at allocation; a cross-clone collision (two records, one id) is a US-3 conflict, never a silent merge.
- [ ] No id anywhere is computed as "max + 1" of local rows for a table that is dumped.

**API tests:** two clones each allocate 50 decisions and 500 events offline, then merge: all distinct; old and new decision ids cited in one plan pass `check-plan`.

### US-5 Machine-local rows stay out of the dump
- [ ] Leases leave the dumped `kv` table and live beside the worktree registry, which is already excluded (`state-store.js` `dumpTables`).
- [ ] No pid, local path or lease ever appears in `.planning/state/`; a test greps the dump after a run with leases and worktrees.
- [ ] The upgrade moves an existing `leases` row out of the dump.

**API tests:** begin and end a lease, register a worktree, then check the dump; upgrade with an existing `leases` row.

### US-6 Phase claim through git (A-12)
- [ ] Starting a phase records its owner (git user email) on the phase row, commits the dump and pushes at once when a remote exists.
- [ ] A rejected push leads to pull, import and re-check: if another owner claimed the phase first, this run does not start it and the dispatcher offers the next free phase.
- [ ] A phase claimed by another person is never returned as startable; `roadmap next` names the owner.
- [ ] A claim ends when the phase completes or is parked as failed; an explicit release command, runnable by anyone, frees a stale claim and records who released it.
- [ ] With no remote, or a remote that cannot be reached, the claim is local and the run continues; an unreachable remote is reported once, never retried in a loop.
- [ ] A solo project with one person sees no change in behaviour beyond the claim commit.

**API tests:** two clones race for one phase against a bare remote (one wins, the other takes the next phase); release of a stale claim; no remote; unreachable remote.

### US-7 Fast `roadmap next`
- [ ] Phase completion truth for `roadmap next` comes from the store (phase status, recorded plan completion and verdicts) or from one `git log` for all phases, never one git process per phase.
- [ ] On a 60-phase fixture with history `roadmap next` answers in about 1 s; the number of git processes it spawns does not grow with the number of phases.
- [ ] The answer equals today's answer on the same fixture (same action and phase).

**API tests:** spawn count on fixtures of 5 and 60 phases; equality against the current answer.

### US-8 Read-only probe
- [ ] `roadmap next` without a start flag writes nothing: no `phase_start`, no `gate_baseline`, no dump change.
- [ ] The roadmap runner starts a phase through one explicit start form, which logs `phase_start`, takes the US-6 claim, and is idempotent per phase start (a repeat does not log a second start).
- [ ] `execute-roadmap.md` uses the start form; a test fails if it calls the probe and relies on a logged start.

**API tests:** probe twice (dump unchanged, no events); start twice (one `phase_start`); workflow grep check.

**Merge-rule evidence (probe, 2026-12-18):** base rows k1..k4; branch A edits k2; branch B deletes k2 and edits k3; `git merge` with `merge=union` finishes "clean" and leaves k2 resurrected with A's edit, and k3 twice (B's edit and the stale base line), in non-sorted order. The import rule of US-2 and the report of US-3 exist for exactly these lines.

---

## UX Notes

No screens. The surface is CLI output and the generated views.
- After a pull, the next GSD command prints one line when it imported changes ("imported N rows from the dump") and one line when conflicts exist, naming the listing command.
- The conflict listing is one block per conflict: table and key, the two values side by side, author and time of each, and the exact resolve command.
- `roadmap next` names a phase's owner when another person holds it.
- Error messages name the fixing command (corrupt dump line, unreachable remote).

---

## MVP Boundary

**MVP (Phase 1):**
US-1, US-2, US-3, US-4, US-5, US-6, US-7, US-8.

**Phase 2 (deferred):**
- Field-level merge of one row, or clock-based ordering of events (git-bug style).
- A conflict view in STATE.md.
- Claim expiry by time; claims are released explicitly or by completion in MVP.

---

## Non-Functional Requirements and Compliance

On top of `.planning/prds/BASELINE.md`:
- **Correctness under merge:** import is idempotent and order-independent (importing the same dump twice, or two dumps in either order, gives the same store). This is the property the convergence test pins.
- **Clocks:** a one-sided change is decided by the `rev`/`prev` chain, never by clock; clocks only order the two sides of a true conflict, which is then reported, so a skewed clock cannot drop a row silently.
- **Performance:** store open with an unchanged dump stays within the baseline's well-under-100 ms; an import of a 10,000-row dump completes in under 1 s.
- **Network:** the only network action is the claim push (US-6); it has a deadline and never runs inside a store transaction.
- **Personal data:** the claim owner is the git user email, which is already in every commit; no new personal data.
- **Abuse:** anyone with push access can release a claim; the release records who did it. Git access control is the only access control.
- **Compliance:** none (developer tooling; baseline).

**Settings:** none new. The `merge=union` line is written by GSD into `.planning/.gitattributes`. Fixed in code: the row key per table, the merge rule, the id format, and the claim flow.

---

## Tech Candidates

Uses the product baseline (Node CLI, better-sqlite3, git). Additions:
- **Git built-in `merge=union` attribute** for `.planning/state/*.jsonl`: no driver to install per clone, works for merge, rebase and cherry-pick. Alternative: a custom merge driver (needs per-clone `git config`, rejected by the owner rule). https://git-scm.com/docs/gitattributes
- **Random time-ordered ids:** UUIDv7 layout (RFC 9562) generated in the tool; ULID is the alternative with the same properties. Node 22.17 (the fork's runtime here) has no built-in v7 (probe: `typeof crypto.randomUUIDv7` is `undefined` on v22.17.0), so generation is a few lines, not a dependency.
- **Architectural constraints:** import runs inside the store's existing immediate transaction; no git hooks are required for correctness (the hash check on open covers pull, merge, checkout and rebase); the claim push is the only network call.

---

## Research Findings

- beads gives work items hash ids (`bd-a1b2`) to "prevent merge collisions in multi-agent/multi-branch workflows"; its JSONL file is an export, and its store is Dolt with cell-level merge: https://github.com/steveyegge/beads. Mirror docs say sequential ids fail when agents create issues concurrently or branches number independently: https://beads.gascity.com/core-concepts/hash-ids.md (official page returned 404). Supports A-11.
- git-bug stores operations in git refs, ids are hashes of the first operation, ordering uses Lamport clocks and the design warns against wall-clock ordering: https://raw.githubusercontent.com/git-bug/git-bug/master/doc/design/data-model.md. Supports clock-free one-sided merges; Lamport clocks are deferred as heavier than needed.
- git-appraise keeps one JSON item per line in git notes so notes merge with `cat_sort_uniq`; for duplicates the latest timestamp wins: https://github.com/google/git-appraise. The same line-per-record shape this PRD uses.
- Fossil identifies every artifact by content hash; divergent work is a fork resolved by merge: https://fossil-scm.org/home/doc/trunk/www/concepts.wiki.
- Jujutsu stores conflicts as data instead of markers and resolves them later; concurrent edits make a change "diverged", reported to the user: https://github.com/jj-vcs/jj/blob/main/docs/conflicts.md and https://github.com/jj-vcs/jj/blob/main/docs/operation-log.md. Jujutsu change ids are random: https://github.com/jj-vcs/jj/blob/main/docs/glossary.md. Supports A-10 (record the conflict, keep working, resolve later).
- git `merge=union` takes lines from both versions instead of conflict markers and "tends to leave the added lines in the resulting file in random order and the user should verify the result": https://git-scm.com/docs/gitattributes. The docs say nothing about deletions; the scratch-repo probe (Acceptance Criteria, merge-rule evidence) shows a deleted row and a stale version both coming back. Supports A-09 (row collapse by the `rev`/`prev` chain; removal is a status, so a resurrected deletion becomes a reported two-head conflict).
- UUIDv7: 48-bit millisecond timestamp plus random bits, sortable; RFC 9562 section 5.7: https://www.rfc-editor.org/rfc/rfc9562. ULID: same layout idea, 80 random bits: https://github.com/ulid/spec. Node lists `crypto.randomUUIDv7` in its docs (https://nodejs.org/api/crypto.html); the version that added it is unverified, and it is absent on v22.17.0 here.
- None of the surveyed tools documents a scheme for readable sequential ids across clones; all use hash or random ids (unverified that no such scheme exists elsewhere).
- Codebase evidence: `state-store.js` (`tx`, `writeDump`, `restoreDump`, `refuseEmptyOverDump`, `dumpTables`, MIGRATIONS v1-v2 integer ids); `decisions.js` `nextId`; `dispatch-lease.js` `readLeases`/`writeLeases` (leases in `kv`); `gsd-tools.js` `cmdRoadmapNext`, `closedPhaseKeys`, `makeTruthFn`, `phaseTruth`; `review-gate.js` `readLog`; 66-REVIEW F-66-5 and F-66-6; `references/resilience.md:136`.

---

## Open Questions

None critical. The owner approved the direction (draft, 2026-12-18); every choice below is an assumed default (unattended run).

---

## Assumptions

- **A-08** The committed dump is the source of truth; the per-clone store is a cache that imports a changed dump before any read or write. (costly)
- **A-09** (superseded by the owner decision in the ledger) Append-only tables are a plain union by random id; mutable rows carry `rev`/`prev` and collapse along that chain (two heads = conflict); nothing is hard-deleted, removal is a status. Owner revision 2026-12-18: no tombstones, no merge-base comparison. (costly)
- **A-10** A true same-row conflict applies the newer version, keeps the other and reports both with a resolve command; it never blocks. (costly)
- **A-11** Random time-ordered ids for events and internal keys; new D-/A-/R- ids get a short random suffix; existing numbered ids stay and are never renumbered. Chosen over renumbering (breaks cites already committed by the other side) and author tags (needs a per-person setting and a uniqueness check). (costly)
- **A-12** Starting a phase claims it by committing and pushing the owner at once; first push wins; no remote means a local claim; release on completion or by an explicit command. (costly)

---

*PRD Status: pending*
*Stored: .planning/prds/pending/multi-user-project-state.md*
*Ready for: /gsd:new-milestone*
