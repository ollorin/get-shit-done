# Milestones


## v1.9.0 GSD Enhancements (Shipped: 2026-02-19)

**Phases completed:** 17 phases, 85 plans, 37 tasks
**Files changed:** 319 files, 77,815 insertions
**Timeline:** 2025-12-14 → 2026-02-19 (~67 days)

**Key accomplishments:**
- Intelligent auto model selection with 0-100 complexity scoring routes tasks to Haiku/Sonnet/Opus with quota-aware downgrade
- Haiku output validated by Sonnet; circuit breakers (iteration caps, timeouts, error escalation) and feedback learning loops prevent runaway execution
- Knowledge system: SQLite + sqlite-vec with FTS5 hybrid search, TTL lifecycle, type-weighted ranking, deduplication (global + project scopes)
- Session-end Haiku extraction of decisions/lessons from Telegram sessions; historical conversation mining reuses same pipeline
- Daemon+adapter Telegram MCP: Unix socket IPC, forum thread Q&A, multi-session routing, voice transcription, thin stdio adapter
- Autonomous roadmap execution: Opus coordinator spawns per-phase sub-coordinators with fresh context, parallel execution, token monitoring, checkpoint resume
- One-command installation, doc compression hooks (60-70% token reduction), multi-instance MCP safety with per-session JSONL and file locking

---


## v1.10.0 Autonomous Phase Discussion (Shipped: 2026-02-21)

**Phases completed:** 33 phases, 125 plans, 37 tasks

**Key accomplishments:**
- (none recorded)

---


## v1.14.0 Enforcement & Integration (Shipped: 2026-07-06)

**Phases completed:** 10 phases (44-53), 37 plans
**Files changed:** 206 files, +24,783 / -20,906
**Timeline:** 2026-07-04 → 2026-07-06 (built autonomously via prd → new-milestone → execute-roadmap; merged to main via PR #3)
**Tests:** 155 → 514 (all green)

**Key accomplishments:**
- Deterministic enforcement: `verify phase-gate` computes expected artifacts from the actual git diff (not self-reported metadata) and blocks completion; `DEFERRED.json` waiver protocol makes silent skipping of mandatory steps structurally impossible — the fix for the "mandatory steps get skipped" pain point
- Satellite capabilities injected into the golden path: conversation mining at complete-milestone, confidence-gated discovery inside /gsd:prd, auto-spawned debugger on repeat execution failure, Nyquist coverage folded into the verifier
- Knowledge system fully auto-wired: write-path safety guard with new secrets/PII filter, lifecycle/feedback/checkpoint on triggers, milestone-cadence consolidation with real synthesis; redundant CLI removed
- Run self-resilience: auto-resume from checkpoints on coordinator death (staleness-heartbeat + session-limit signature), pre-flight quota estimate, live quota-corruption self-heal (repaired a real 73965% reading mid-run); Telegram overnight blocking-question fallback
- Observability & hygiene: version-skew detection (`doctor` + content-hash manifest), agent self-report telemetry, single-source model registry, behavioral eval harness with CI, prompt budgets (5 oversized agents restructured hard-rules-first), prompt-injection hardening
- Reliability: guarded JSON.parse, execFileSync hardening, atomic state writes, GitHub Actions CI; doc-compression hook resurrected (dead-on-arrival since built — now fires at ~90% measured reduction)

---


## v1.15.0 Self-Improving Quality Loop (Shipped: 2026-07-06)

**Phases completed:** 8 phases (54-61), 27 plans
**Files changed:** 59 files, +11,755 / -142
**Timeline:** 2026-07-06 02:41 → 20:18 (~17.6 hours, single-day autonomous execution-roadmap run)
**Tests:** 514 → 905/905 (all green)

**Key accomplishments:**
- Structured handoffs & invariant re-injection (Phase 54, MILE-40): a fixed 5-section handoff brief (goal, decisions, risks, file map, hard rules) travels coordinator→executor→verifier; checkpoint resume re-reads hard rules/invariants verbatim from source files, never from summaries
- Failures-to-regression pipeline (Phase 55, MILE-32): confirmed-root-cause debugger sessions and `gaps_found` verification failures auto-write candidate eval fixtures to a review queue; accepted candidates become permanent CI regression cases via `eval regress`
- Reflective prompt optimization (Phase 56, MILE-33): per-agent `prompt-optimize` reads eval failures + telemetry, produces a diagnosis and a candidate revision diff — auto-rejected on budget/eval-assertion violation, always human-approved, never auto-applied
- Outcome-informed routing ledger & bounded escalation (Phase 57, MILE-34/35): task-router consults a per-tier outcome ledger built from execution-log + telemetry (fail-open on corruption/absence, minimum-sample gated); capability-related failures escalate haiku→sonnet→opus bounded to one retry per tier, recorded in the ledger
- Honest token accounting (Phase 58, MILE-36): real per-task token usage recorded during execution; savings report computed from recorded data against the configured baseline, with explicit empty/partial-coverage honesty instead of invented numbers
- Dormant quality agents wired in (Phase 59, MILE-37/38): gsd-test-writer spawns after every source-touching implementation task and gsd-integration-tester spawns at phase completion when dependencies are declared, both config-toggleable (default off), with loud-deviation (never silent-skip) on missing output
- Adversarial plan review (Phase 60, MILE-39): high-risk plans get attacker/defender/judge trio review (randomized presentation order) instead of a single-pass checker; a durable verdict artifact routes critical findings into the existing plan-revision loop
- Project-aware pre-PR gate (Phase 61, MILE-41): detects project type and command set from the project's own manifest files and self-hosts on the GSD repo itself (905/905 passing); unknown project types degrade to a minimal universal check set with a loud notice, never a crash

**Note:** the CLI's `milestone complete` auto-count (61 phases, 215 plans) reflects every phase directory ever created in `.planning/phases/` — not scoped to this milestone — because `cmdMilestoneComplete` has no phase-range filter (same root cause previously seen at v1.14.0). Corrected here to the actual v1.15.0 scope: phases 54-61, 27 plans (verified by counting `*-SUMMARY.md` files).

---

## v1.16.0 SQLite Project State (In Progress)

**Started:** 2026-12-17
**Phases planned:** 7 phases (62-68), 21 plans
**Requirements:** MILE-42 through MILE-47 (6 requirements from sqlite-project-state PRD)

**Goal:** Move GSD project state into one SQLite store shared by all worktrees, port or delete the markdown-patching gsd-tools commands, make parallel phases/plans a reliably planned and dispatched default with balance, and add a worktree reaper.

**Phases:**
- 62: SQLite Store Foundation (US-1)
- 63: State Command Surface (US-1)
- 64: Migration & Rendered Views (US-2, US-3)
- 65: Worktree Registry & Reaper (US-2, US-7)
- 66: Parallel Phase Dispatcher (US-5)
- 67: Parallel Plan Dispatcher (US-6)
- 68: Command Review & Prose Cleanup (US-4)

**Key constraints:**
- Simple and elegant, no over-engineering
- No daemons, sync services, merge drivers, two-way markdown↔DB sync
- Prefer deleting code over wrapping it
- Every phase should leave the codebase smaller or equal

---


## v1.18.0 MVP Mode (Shipped: 2026-12-19)

**Phases completed:** 4 phases (70-73), 6 plans. Merged as PR #13 (05dd20af).

**Key accomplishments:**
- `project.mode: mvp` and a reduced pipeline (one research and one plan-check round, smaller budgets; risk phases keep the threat model, a real-stack test per risk flow and the security review) (phase 70)
- Per-stack rule packs and an MVP overlay rule that `project sync` removes after a switch to `standard`, which applies from the next phase start (phase 71)
- MVP interview (at most five questions), known-stack fit with an owner question when nothing fits, and 2-4 MVP PRDs via `gsd-tools mvp` (phase 72)
- An MVP milestone composes every approved PRD and ends with a ready build and a delivery record (preview URL or artifacts, or NOT DELIVERED with owner steps) (phase 73)

**Audit:** one gap (INT-1, ready-build result keys) fixed in dcf8524f; all 9 requirements (MILE-57..65) satisfied.

**Known limits:** the catalogue build and preview commands were never run (no toolchain or credentials); an iOS build without Apple signing marks the whole record NOT DELIVERED.

---

