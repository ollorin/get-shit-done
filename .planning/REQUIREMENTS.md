# Requirements: v1.16.0 SQLite Project State

**Defined:** 2026-12-17
**Source PRD:** `.planning/prds/pending/sqlite-project-state.md`
**Core Value:** Claude learns to make autonomous decisions based on the user's reasoning patterns, only stopping for actions that are irreversible, external, or cost money — dramatically reducing interaction overhead while preserving safety.

## v1 Requirements

MILE-42 through MILE-48 map 1:1 to the PRD's US-1 through US-7. The Phase column is the sole traceability owner; dependencies and supporting work do not duplicate that mapping.

### Transactional Project State

- [x] **MILE-42** (US-1 — primary: Phase 63; writers: Phase 64): Agents can read and change project state through one command surface backed by a transactional SQLite store, so concurrent writers never lose, misplace, or regress an update.
  - Status-like state lives in one SQLite file in WAL mode; writes use short immediate transactions with a busy timeout.
  - State changes, run events, resume state, and checkpoints commit atomically; ids are store-allocated and statuses are allow-listed without synonym folding.
  - Commands address phases and plans by id; unknown ids and missing stores are clear errors.

### Worktree-Sharing, Migration, and Readable Views

- [x] **MILE-43** (US-2 — primary: Phase 65; backup: Phase 66): Agents in any worktree of a clone can see and change the same project state as the main checkout without a merge, and lane merges do not conflict over state files.
  - The shared store is discoverable from every worktree and is not committed.
  - A write from one worktree is immediately visible from the main checkout and other worktrees.

- [x] **MILE-44** (US-3 — primary: Phase 64; migrate and backup: Phases 63, 66): The owner can convert an existing project with one command and keep readable STATE.md, ROADMAP.md, and DECISIONS.md in git.
  - `gsd-tools state migrate` imports the existing status-like state idempotently, reports its imports, and leaves the project unchanged after a failed import.
  - `gsd-tools state render` produces clearly marked generated views; a check detects stale or hand-edited committed views.
  - Migration succeeds on a copy of the casino-mall `.planning` tree, and deleting the store and re-migrating the committed views restores the state.

### Worktree Lifecycle

- [x] **MILE-45** (US-7 — primary: Phase 65): The owner can have GSD register every worktree it creates and reap orphaned worktrees so a killed run leaves nothing half-done and a rerun starts cleanly.
  - Registrations record owner, branch, phase or plan, and lease.
  - `gsd-tools worktree reap` removes clean orphans but reports, rather than deletes, worktrees with unmerged work.
  - The runner reaps at start, reruns recover when old branches exist, and no new worktree is created while an unreaped orphan exists.

### Parallel Execution

- [x] **MILE-46** (US-5 — primary: Phase 65): The roadmap runner can start every independent phase that is ready now, finish-first and within the configured cap, without overlapping file claims.
  - The dispatcher reports free slots, refuses overlapping phases, and does not start dependents of failed phases.
  - `/gsd:execute-roadmap` actually starts returned phases in parallel.

- [x] **MILE-47** (US-6 — primary: Phase 65): Phase coordinators can run independent, file-disjoint plans in parallel by default within the configured plan cap.
  - The planner assigns parallel waves from dependencies and file claims.
  - The plan checker flags unjustified serialization, and the dispatcher hands out every ready plan under the cap while preserving overlap and lease gates.

### One-Way State Management and Cleanup

- [x] **MILE-48** (US-4 — primary: Phase 64): Maintainers have exactly one way to change state: every markdown-patching command is reviewed and ported or deleted, and every hand-edit instruction is replaced by a command.
  - A committed review table records each command's reuse, rewrite, or delete verdict and reason.
  - Markdown-patching state paths and separate JSON/JSONL state files are removed without a dual-write period.
  - A grep test prevents new hand-edit instructions; removed behavior's tests are deleted or rewritten, and `decisions amend` supports both A- and D- rows.

## Future Requirements

Deferred beyond this milestone's MVP boundary:

- **Token-usage and routing reporting:** reporting queries beyond what MILE-42 needs.
- **Remaining `gsd-tools.js` modularization:** module splits unrelated to the state code changed by this milestone.

## Out of Scope

| Feature | Reason |
|---------|--------|
| Moving PLAN.md bodies, SUMMARY.md, VERIFICATION.md, CONTEXT.md, RESEARCH.md, or PRDs into SQLite | Authored documents remain markdown (A-03). |
| Changing the knowledge system's SQLite database | It remains separate and unchanged. |
| A daemon, server, sync service, merge driver, or two-way markdown/database synchronization | Explicit owner simplicity constraint. |
| Multi-machine or networked state sharing | The WAL store is local to one clone (A-01). |
| A state UI or dashboard | CLI and rendered markdown are the user-facing surfaces. |
| Changing the GSD workflow model beyond dispatch and state writes | Preserve phases, plans, waves, and reviews. |
| Splitting the rest of `gsd-tools.js` for its own sake | Only state code touched by this milestone moves. |

## Traceability

| Requirement | PRD Story | Phase | Status |
|-------------|-----------|-------|--------|
| MILE-42 | US-1 | Phase 63 | Complete |
| MILE-43 | US-2 | Phase 65 | Complete (lane merges resolve store files with state render / state snapshot) |
| MILE-44 | US-3 | Phase 64 | Complete (backup: Phase 66) |
| MILE-45 | US-7 | Phase 65 | Complete |
| MILE-46 | US-5 | Phase 65 | Complete |
| MILE-47 | US-6 | Phase 65 | Complete |
| MILE-48 | US-4 | Phase 64 | Complete |

**Coverage:**
- v1 requirements: 7 total
- Mapped to exactly one primary phase: 7
- Unmapped: 0
- PRD User Stories covered: 7/7

---
*Requirements defined: 2026-12-17*
*Last updated: 2026-12-18 after the v1.16.0 audit gap closure (phases 63-66)*
