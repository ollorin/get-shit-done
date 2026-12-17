<!-- stage: complete -->
<!-- approval: assumed 2026-12-17 -->

# PRD: sqlite-project-state

**Created:** 2026-12-17
**Status:** pending
**Concept:** Move GSD project state (roadmap, phase and plan status, execution order, decisions, run log) from shared `.planning/*.md` files into a SQLite store so parallel agents stop corrupting it; review the gsd-tools commands that read and patch those markdown files (reuse, rewrite or delete); make parallel execution of phases within a milestone and plans within a phase a reliably planned and reliably dispatched default, with a balance that avoids worktree sprawl.
**Inputs:** raw text (owner request 2026-12-17) | brief: .planning/PROJECT.md | siblings indexed: 2

**Design rule from the owner:** simple and elegant, no over-engineering. No sync daemon, no merge driver, no two-way sync. Code deleted counts as progress.

---

## Problem Statement

**Target user:** the owner running GSD unattended (`/gsd:execute-roadmap` in full auto), and the agents GSD spawns (roadmap runner, phase coordinators, executors, verifiers).

**Problem:** project state lives in about 14 files under `.planning/` (STATE.md, ROADMAP.md, EXECUTION_LOG.md, DECISIONS.jsonl and DECISIONS.md, config.json, DEFERRED.json, execution-state.json, token-usage.jsonl, routing-ledger.json, CHECKPOINT files, and the status fields in phase frontmatter). About 30 read-modify-write sites in `get-shit-done/bin/gsd-tools.js` write them through `atomicWriteFileSync` (gsd-tools.js:398-402), which is atomic per file but takes no cross-process lock. Workflow prose also tells agents to edit the files by hand. Only dispatch leases take a lock (`withLock`, dispatch-lease.js:91). STATE.md:118 records lost-update prevention as out of scope for Phase 44.

Each git worktree also carries its own copy of the committed state files. Parallel lanes therefore see different truths until merge time, and the merge itself conflicts in the planning files: `decisions.js repair` already exists to drop conflict markers from the ledger.

Consequences seen in practice (evidence in Research Findings):
- lost updates when two agents write the same file;
- status marks landing on the wrong phase or plan row;
- a "complete" status regressing after a merge;
- coordinators resuming from a stale STATE.md;
- needless re-runs of tests and agents;
- manual repair sessions.

**Parallelism:** plans already carry `wave`, `depends_on` and `files_modified`. Two executors may run on file-disjoint plans (dispatch-lease.js:168, MAX_EXECUTORS = 2). Phases are different: `roadmap-dispatch next()` returns one action per call (roadmap-dispatch.js:121-149), so "up to 3 phase coordinators" exists only as prose. Worktrees are created and removed by workflow prose. Nothing reaps a worktree left by a dead orchestrator, and a rerun's `git worktree add -b` fails when the branch already exists.

**Today's workaround:** the owner or a coordinator repairs the files by hand and reruns phases. Execution stays mostly serial.

**Gap:** GSD needs three things it does not have:
- one transactional store shared by every worktree;
- one command surface that reads and writes it;
- a scheduler that returns everything that can run now, under a cap.

---

## Goals

1. Parallel agents never lose, misplace or regress a status update. This holds in one checkout and across several worktrees.
2. Every state change goes through one `gsd-tools` command surface; no workflow tells an agent to hand-edit a state file.
3. Independent work runs in parallel by default, within a small cap, without leaving half-done worktrees behind: a roadmap run executes independent phases in parallel, and a phase executes independent plans in parallel.
4. The codebase gets smaller: markdown-patching and per-file locking code is deleted, not wrapped.
5. Humans and git history still see readable STATE.md and ROADMAP.md.

---

## Non-Goals

- Moving authored documents into the database: PLAN.md bodies, SUMMARY.md, VERIFICATION.md, CONTEXT.md, RESEARCH.md and PRDs stay markdown (A-03).
- Changing the knowledge system's SQLite database (`knowledge`): it stays separate and unchanged.
- A server, daemon, sync service, git merge driver or two-way markdown↔DB sync (owner rule).
- Multi-machine or networked state sharing: the store is local to one clone (A-01).
- A UI or dashboard for state.
- Changing the GSD workflow model itself (phases, plans, waves, reviews) beyond what dispatch and state writes need.
- Splitting gsd-tools.js into modules for its own sake (a PROJECT.md candidate); only the state code this PRD touches moves.

---

## Success Metrics

| Metric | Target or direction | Measured from |
|---|---|---|
| Lost or misplaced state updates under concurrent writers | 0 in the concurrency test: N parallel writers, M updates each, all present and on the right row | concurrency test log |
| Lines of state-file read/patch code in `get-shit-done/bin` | down by at least half against the branch base | `git diff --stat` of the milestone vs base, recorded in the milestone SUMMARY |
| Workflow/agent prose that instructs a hand edit of STATE.md or ROADMAP.md | 0 | a grep check added to the test suite |
| Phases running in parallel when the roadmap allows it | the synthetic roadmap with 2 independent phases runs both at once | run events in the store (start/end timestamps overlap) |
| Orphan worktrees after a killed roadmap run plus one rerun | 0 | `git worktree list` after the reaper test |

---

## Relationship to Adjacent PRDs

| PRD | Direction | What crosses the boundary |
|---|---|---|
| enforcement-and-integration (done) | needs | Hooks and gates that read state (owner-approve, phase gates) must read through the new command surface; their behaviour does not change. |
| self-improving-quality-loop (done) | shares | Its state-like records (run events, metrics) become tables in the same store. This PRD owns the store; that PRD owns what the loop does with the data. |

---

## User Stories

- **US-1** As an agent, I want to read and change project state through one command surface backed by a transactional store, so that concurrent writers never lose or misplace an update.
- **US-2** As an agent working in a git worktree, I want to see and change the same state as the main checkout, so that lanes do not diverge and merges do not conflict on state.
- **US-3** As the owner, I want to convert an existing project with one command and keep readable STATE.md and ROADMAP.md in git, so that adoption is safe and history stays reviewable.
- **US-4** As a maintainer of GSD, I want two things done so that there is one way to change state:
  - every markdown-patching state command is reviewed and either ported to the store or deleted;
  - every hand-edit instruction in the prose is replaced by a command.
- **US-5** As the roadmap runner, I want the dispatcher to return every phase that can start now under the cap, finish-first, so that independent phases run in parallel without sprawl.
- **US-6** As a phase coordinator, I want file-disjoint plans to run in parallel by default, so that phases finish sooner. For this:
  - the planner always emits parallel waves when plans are independent;
  - the dispatcher hands out every ready plan under the cap.
- **US-7** As the owner, I want worktrees registered in the store and reaped when their owner is gone, so that a killed run leaves nothing half-done behind and a rerun starts cleanly.

---

## Acceptance Criteria

### US-1 One command surface, transactional store
- [ ] All status-like state of A-03 is stored in one SQLite file. Writes run in short immediate transactions with a busy timeout, in WAL mode.
- [ ] These commands and data read and write the store, not markdown or JSON files:
  - `gsd-tools state *`, `roadmap *`, `phase add|insert|remove|complete` and `roadmap-dispatch`;
  - decisions, the execution log, leases, retry counters, waivers and checkpoints.
- [ ] Concurrency test:
  - at least 8 processes each apply at least 50 status updates, to different phases and plans and to the same ones;
  - afterwards every update is present on its own row;
  - no write failed with "database is locked".
- [ ] A state change and its run event are one transaction; resume and checkpoint state are written in that same transaction.
- [ ] Ids of decisions, phases, plans and findings are allocated by the store; two lanes never receive the same id.
- [ ] Status values are an allow-list; a synonym ("done", "ok", "passed") is refused, never folded into "completed".
- [ ] Commands address phases and plans by id; tests use fixtures with several phases, so a write landing on another phase's row fails a test.
- [ ] A missing or unreadable store is a clear error naming the migration command, never an empty default state.

**API tests:**
- happy path per command;
- concurrent writers;
- a locked database retried within the busy timeout;
- a missing store;
- an unknown phase or plan id is an error, not a silent no-op;
- a status transition outside the allowed list is refused.

### US-2 Shared across worktrees
- [ ] The store is found from any worktree of the clone (A-01) and is not committed.
- [ ] A status written from a worktree is visible from the main checkout immediately, without a merge.
- [ ] Merging a worktree branch produces no conflict in state files, because state files no longer change on lane branches.

**API tests:** write in a worktree and read in the main checkout; two worktrees writing concurrently.

### US-3 Migration and readable views
- [ ] `gsd-tools state migrate` imports these into the store, idempotently, and reports what it imported:
  - STATE.md and ROADMAP.md;
  - DECISIONS.jsonl;
  - the JSON/JSONL state files;
  - the status fields of phase frontmatter.
- [ ] The migration succeeds on a copy of the casino-mall `.planning` tree, and the rendered views carry the same phases, statuses and decisions as before (A-07).
- [ ] `gsd-tools state render` writes STATE.md, ROADMAP.md and DECISIONS.md from the store, marked as generated. The coordinator commits them at plan, phase and milestone end (A-02).
- [ ] A check fails when a rendered view committed at the end of a phase differs from what the store renders at that point (a stale or hand-edited view).
- [ ] Recovery: deleting the store and re-running the migration on the committed views restores the state (A-04).

**API tests:**
- migrate twice (idempotent);
- migrate a malformed STATE.md: a clear error, nothing half-imported;
- render round-trip.

### US-4 Command review and prose cleanup
- [ ] A review table is committed in the milestone's research or first phase. Each row is a command, its verdict (reuse, rewrite or delete) and the reason.
- [ ] `atomicWriteFileSync` is no longer used for state, and the separate JSON/JSONL state files are gone (A-06: no dual-write period).
- [ ] Workflows and agents no longer instruct a hand edit of STATE.md, ROADMAP.md, DECISIONS or the JSON state files. Context reads in the `@.planning/STATE.md` style may stay (they read the rendered view), or they may call a read command instead.
- [ ] A test fails on any new prose instruction to edit a state file by hand.
- [ ] Existing tests of removed behaviour are deleted or rewritten, not skipped.
- [ ] `decisions amend` works for A- rows as well as D- rows, through the store.

**API tests:** a grep check over `agents/`, `commands/` and `get-shit-done/workflows/`.

### US-5 Parallel phases with balance
- [ ] The dispatcher returns all phases whose dependencies are complete, up to the phase cap (A-05), and tells the runner how many slots are free.
- [ ] Finish-first: while a started phase can use a free slot, no new phase is started.
- [ ] Phases whose declared file claims overlap are not dispatched together.
- [ ] `/gsd:execute-roadmap` actually starts the returned phases in parallel; the prose rule becomes code-driven.
- [ ] Given a synthetic roadmap with two independent phases and one phase that depends on both, the first two run concurrently and the third runs after both.

**API tests:**
- dependency ordering;
- the cap is respected;
- finish-first;
- overlap refusal;
- dispatch after a failed phase: its dependents are not started.

### US-6 Parallel plans by default
- [ ] The planner always assigns waves; plans without dependencies and with disjoint files share a wave.
- [ ] The plan checker flags a plan set that serialises file-disjoint, independent plans without a stated reason.
- [ ] The dispatcher returns every ready plan of the phase up to the plan cap; the existing overlap and lease checks stay the gate.

**API tests:** wave assignment from dependencies and files; the checker flag; the dispatcher returns two ready plans.

### US-7 Worktree registry and reaper
- [ ] Every worktree GSD creates is registered in the store with its owner, branch, phase or plan, and lease.
- [ ] `gsd-tools worktree reap` removes a registered worktree when its owner is gone and its branch has no unmerged work. A worktree with unmerged work is reported, not deleted.
- [ ] The runner calls the reaper at start. A rerun after a killed run creates its worktree even when the old branch exists.
- [ ] No new worktree is created while an unreaped orphan exists (A-05).

**API tests:** reap a clean orphan; keep and report a dirty orphan; rerun after a kill.

---

## UX Notes

There are no screens. The user-facing surface is:
- the CLI output of `gsd-tools`;
- the rendered STATE.md and ROADMAP.md.

Rendered views keep today's layout closely enough that a human does not need to relearn them. Each starts with a one-line "generated, do not edit" notice. Error messages name the command that fixes the problem (migrate, render, reap).

---

## MVP Boundary

**MVP (Phase 1):**
US-1, US-2, US-3, US-4, US-5, US-6, US-7.

**Phase 2 (deferred):**
- Moving token-usage and routing statistics into reporting queries beyond what US-1 needs.
- Splitting the rest of gsd-tools.js into modules.

---

## Non-Functional Requirements and Compliance

- **Concurrency:** one writer at a time by design (SQLite). Every write transaction is short, with no network or agent work inside it. The busy timeout is a few seconds; a write that still cannot get the lock fails loudly, never silently.
- **Durability:** WAL mode. The store lives on local disk only, because SQLite WAL does not work on network file systems.
- **Performance:** a state read or write completes in well under 100 ms on a project with 100+ phases.
- **Safety:** the migration never deletes the source markdown until the import is verified. A failed import leaves the project as it was.
- **Security:** no secrets in the store; the store is not committed.
- **Compliance:** none (developer tooling).

**Settings:** config keys in `.planning/config.json`, changed by the owner without a code change:
- `parallel.max_phases` (default 2);
- `parallel.max_plans` (default 2, the existing executor cap);
- `parallel.finish_first` (default true).

Fixed in code:
- the status allow-lists and transitions;
- the store location rule;
- the transaction discipline.

---

## Tech Candidates

- **better-sqlite3:** already a dependency of the fork, used by the knowledge system. Its synchronous API suits a CLI that runs one short command per call.
  - Alternative: `node:sqlite`, built into recent Node versions, which removes the native build. It is newer; choose it only if the fork's minimum Node version allows it.
- **SQLite WAL mode + busy timeout + immediate write transactions:** the standard recipe for several local processes sharing one database file.
- **Location:** the git common directory (`git rev-parse --git-common-dir`), which every worktree of a clone shares (A-01).
- **Rendered markdown views** for git history, instead of a committed data export; one-way only (A-02).
- **Architectural constraints:**
  - no daemon;
  - every command opens the store, does one transaction and exits;
  - schema changes ship as numbered migrations inside gsd-tools, with a version check.

---

## Research Findings

- beads (Steve Yegge) keeps issues in a local SQLite database for queries and a committed JSONL file as the git-synced form, with an auto-sync step and a merge driver: https://github.com/steveyegge/beads
  - This PRD avoids the JSONL-plus-sync design (owner rule).
  - The idea it keeps: SQLite for local concurrency, a plain-text form for git.
- SQLite WAL allows many readers and one writer at a time; writers queue on the busy timeout. WAL needs all processes on the same host and does not work over network file systems: https://www.sqlite.org/wal.html
- `BEGIN IMMEDIATE` takes the write lock at the start of the transaction. Under WAL this avoids the deadlock-prone upgrade from a read transaction to a write transaction: https://www.sqlite.org/lang_transaction.html
- `git rev-parse --git-common-dir` returns the directory shared by all worktrees of a repository: https://git-scm.com/docs/git-rev-parse and https://git-scm.com/docs/git-worktree
- Codebase evidence (spot-checked):
  - no cross-process lock on state writes (`get-shit-done/bin/gsd-tools.js:398-402`);
  - leases are the only locked state (`dispatch-lease.js:91`);
  - the executor cap is 2 (`dispatch-lease.js:168`);
  - one dispatch action per call (`roadmap-dispatch.js:121-149`);
  - lost-update prevention is out of scope (`.planning/STATE.md:118`);
  - `decisions.js repair` drops merge-conflict markers from the ledger.
- Incident evidence from old Claude Code sessions: see "Incident evidence" below.

### Incident evidence

Mined from about 10,000 old Claude Code session transcripts (2026-11..12, mostly the casino-mall project). Dates are session dates. Quotes were spot-checked against the transcript excerpts; root causes are not traced here.

| Class | Incident | Effect |
|---|---|---|
| Wrong-place write | `state advance-plan` "wrote another phase's status and a different phase's plan line into a project STATE.md" (2026-12-04); "wrote a line for phase 422, which I reverted by hand" (2026-12-05) | manual revert |
| Wrong-place write | `phase complete <N>` "overwrote the Requirements column with the literal string \"Complete\" and the Plans-Complete column with a date" (2026-11-11) | ROADMAP progress table corrupted |
| Unparseable state | "state advance-plan refuses because STATE.md has an unparseable Plan: line"; executors told to leave STATE.md and ROADMAP.md alone (2026-12-05) | position goes stale |
| Stale status | "stale checkpoints were found twice in one session (Phase 300 said 'spawn verifier' when verifier had run; Phase 303 CHECKPOINT said 303-06 pending)" (2026-12-07) | duplicate verifier run |
| Parallel write | merge aborted on `.planning/EXECUTION_LOG.md` (2026-12-10); parallel lanes "conflict when they merge .planning/DECISIONS.jsonl" (2026-11-26) | blocked merges, rulings forced into the main checkout |
| Parallel write | "Finding ids collide between lanes", each lane taking the next free id from its own copy (2026-11-26) | renumbering |
| Parallel write | "TASK-CHECKPOINT.json is phase-scoped, so parallel executors overwrite each other's resume state" | per-plan checkpoint workaround |
| Divergence | DECISIONS.jsonl dirty from other agents while DECISIONS.md is committed; regression test TG-07 red (2026-12-06..16) | red CI, manual render and commit |
| Line cites | cites into STATE.md/ROADMAP.md by line number went stale: "97 stale lines", 105 cites re-pointed (2026-12-10) | about 2 hours of repair |
| Gate bypass | roadmap-dispatch folds "done", "ok", "passed" into "completed" (roadmap-dispatch.js:204-209), but the UI QA and cross-phase gates run only on a literal "completed" (2026-12-04 review) | gates can be skipped |
| Serial execution | "Phase 35 depends only on 30 and 31, so it could have run beside 34" (2026-12-05) | longer critical path |
| Sprawl | several half-done phases in flight at once (415.1, 416b, 415.4, 417) and "don't start untouched closings" (2026-12-10) | coordination overhead, stale checkpoints |

Requirements these add to the stories above:
- ids (decision, finding, phase, plan) are allocated by the store, never as "next free id" from a local file (US-1);
- status is an allow-listed enum with no synonym folding before gates (US-1, US-5);
- resume and checkpoint state is written in the same transaction as the event it records (US-1);
- state commands address rows by id, never by line or table column; tests use multi-phase fixtures (US-1, US-4);
- references into state use ids, not line numbers of the rendered views (US-3);
- `decisions amend` works for A- rows as well as D- rows (US-4).

Full condensed report: `.tmp/incidents/incidents.md` in the main checkout (not committed).

---

## Open Questions

None critical. All decisions below are assumed defaults (unattended run).

---

## Assumptions

- **A-01** The store is one SQLite file under the git common directory, shared by all worktrees, never committed. (costly)
- **A-02** STATE.md, ROADMAP.md and DECISIONS.md become one-way generated views, committed by the coordinator at plan, phase and milestone end. Nothing is imported back except by the one-time migration. (costly)
- **A-03** Status-like data moves to the store; authored documents stay markdown. (costly)
- **A-04** Recovery from a lost store is a re-run of the migration on the committed views; no backup system. State, roadmap, plans and decisions come back (decisions from `.planning/DECISIONS.jsonl`); waiver, checkpoint, lease and event rows are not rebuilt and fail closed: re-run `deferred add` / `phase checkpoint`. (cheap)
- **A-05** Defaults: 2 phases and 2 plans in flight, finish-first, no new worktree while an orphan exists. All are config keys. (cheap)
- **A-06** Hard cut-over: no dual-write period; markdown-patching paths are deleted. (costly)
- **A-07** Acceptance runs on a copy of the casino-mall `.planning` tree plus a synthetic project. (cheap)

---

*PRD Status: pending*
*Stored: .planning/prds/pending/sqlite-project-state.md*
*Ready for: /gsd:new-milestone*
