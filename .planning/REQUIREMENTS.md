# Requirements: GSD Enhancements

**Defined:** 2026-12-17
**Core Value:** Claude learns to make autonomous decisions based on the user's reasoning patterns, only stopping for actions that are irreversible, external, or cost money — dramatically reducing interaction overhead while preserving safety.

## v1 Requirements

### State Management & Concurrency

- [ ] **MILE-42**: Single SQLite store for all project state (roadmap, phases, plans, decisions, execution log, leases, checkpoints) with one command surface, WAL mode, transactional writes, store-allocated IDs, and status enum enforcement (US-1)

### Worktree Sharing & Migration

- [ ] **MILE-43**: Store shared across all worktrees of a clone via git common directory; idempotent migration from markdown/JSON state files; rendered views (STATE.md, ROADMAP.md, DECISIONS.md) generated from store; stale-view detection; recovery via re-migration (US-2, US-3)

### Worktree Lifecycle

- [ ] **MILE-44**: Worktree registry in store with owner, branch, phase/plan, lease; reaper removes clean orphans; dirty orphans reported; no new worktree while orphan exists; rerun after kill recovers cleanly (US-2, US-7)

### Parallel Execution

- [ ] **MILE-45**: Dispatcher returns all ready phases up to cap (default 2); finish-first scheduling; overlap detection on declared file claims; `execute-roadmap` spawns returned phases in parallel (US-5)

- [ ] **MILE-46**: Planner always assigns waves (file-disjoint, dependency-free plans share a wave); plan checker flags unnecessary serialization; dispatcher returns ready plans up to cap (US-6)

### Command Surface Cleanup

- [ ] **MILE-47**: Command review table (reuse/rewrite/delete verdicts); `atomicWriteFileSync` no longer used for state; JSON/JSONL state files removed; no prose instructs hand-editing state files; `decisions amend` works for A- rows (US-4)

## v2 Requirements

Deferred to future release. Tracked but not in current roadmap.

### Analytics & Reporting

- **MILE-48**: Token-usage and routing statistics moved to reporting queries

### Code Organization

- **MILE-49**: gsd-tools.js module split (structural refactor)

## Out of Scope

Explicitly excluded. Documented to prevent scope creep.

| Feature | Reason |
|---------|--------|
| Moving authored documents (PLAN.md, SUMMARY.md, VERIFICATION.md, CONTEXT.md, RESEARCH.md, PRDs) into database | Stays markdown per A-03; only status-like data moves |
| Changing knowledge system SQLite database | Stays separate and unchanged |
| Server, daemon, sync service, merge driver, two-way markdown↔DB sync | Owner rule: simple and elegant, no over-engineering |
| Multi-machine or networked state sharing | Store is local to one clone (A-01); SQLite WAL doesn't work on network filesystems |
| UI or dashboard for state | CLI-only surface; no screens |
| Changing GSD workflow model (phases, plans, waves, reviews) beyond dispatch/state | Milestone is about infrastructure, not workflow redesign |
| gsd-tools.js module split for its own sake | Only state code this PRD touches moves |

## Traceability

Which phases cover which requirements. Updated during roadmap creation.

| Requirement | Phase | Status |
|-------------|-------|--------|
| MILE-42 | Phase 62, 63 | Pending |
| MILE-43 | Phase 64 | Pending |
| MILE-44 | Phase 65 | Pending |
| MILE-45 | Phase 66 | Pending |
| MILE-46 | Phase 67 | Pending |
| MILE-47 | Phase 68 | Pending |

**Coverage:**
- v1 requirements: 6 total
- Mapped to phases: 6
- Unmapped: 0 ✓

---

*Requirements defined: 2026-12-17*
*Last updated: 2026-12-17 after v1.16.0 roadmap creation*
