# Executor Resilience Protocol

This file documents the executor-level extension of the coordinator-death-recovery machinery that already exists in `workflows/execute-roadmap.md` (its `4a. Detect coordinator death` step — see that file for the original, roadmap-orchestrator → phase-coordinator implementation). This document covers the SAME failure modes one level down: phase-coordinator → plan-executor.

> **Scope boundary — read this before assuming this protocol "just handles" a session-limit death.** Every recovery mechanism described below — the sleep-loops, the wait-until-reset logic, the respawn — is PROSE EXECUTED BY AN LLM ORCHESTRATOR. It only fires while that specific orchestrator process is alive and able to keep running tool calls in a loop (e.g. `execute-roadmap.md`'s 4a step recovering a *spawned phase-coordinator sub-agent* that died, while the roadmap orchestrator itself survives to detect it and act). None of it can fire for the failure mode where the TOP-LEVEL orchestrator process is what dies — a process cannot observe or recover from its own death, and there is no meta-orchestrator above it within this protocol to notice. Earlier phrasing here implied this protocol was a complete answer to session-limit death; it is not, and that gap cost real debugging time chasing a "wait-until-reset" path that structurally cannot run when nothing is left running to run it.
>
> The mechanism that actually survives a top-level orchestrator death is external to this protocol and external to the Claude process entirely: an OS-level supervisor script that wraps the `claude` invocation, watches the child process, detects it dying on a session/quota limit, waits for the actual reset, and launches a **brand-new** `claude` process (no memory of the old one — it re-derives everything from the execution events (`gsd-tools execution-log history`) / phase checkpoint rows / `ROADMAP.md`). See `workflows/execute-roadmap.md`'s `<autonomous_resumption>` section for the supervisor invocation pattern and the `GSD_AUTONOMOUS=1` contract that lets a relaunched, unattended orchestrator pass the two human-approval gates (`resume_capability`, `confirm_execution`) it would otherwise stall on with nobody present to answer them.

**Why a separate level is needed:** `execute-roadmap.md`'s 4a step detects a dead *coordinator* and resumes it from its phase-level checkpoint row (lifecycle granularity — which of discuss/research/plan/execute/verify ran). That granularity is too coarse for an executor: a single `execute-plan` run can contain many tasks, and a coordinator-level resume would restart the ENTIRE plan from scratch, redoing already-committed tasks. This protocol adds task-level granularity underneath it. There is no context-based self-stop: an executor works until the plan is done and a full window is handled by auto-compaction (`autoCompactWindow` in the agent frontmatter).

Two failure modes are addressed:

1. **Executor death** — a crash, or an overflow auto-compaction did not prevent, mid-plan.
2. **Session limit death** — the account's rolling session window resets mid-plan, killing the executor.

Both are handled by the same underlying data: a per-task checkpoint that survives the executor's death.

---

## Artifact Schemas

All three artifacts live in `.planning/phases/{phase_dir}/` and are written through gsd-tools (`plan checkpoint`, `phase checkpoint`, store rows; see `checkpoints.md`) and read back with the same commands. None of them are committed per-write except where noted.

### Task checkpoint (`gsd-tools plan checkpoint {plan_id}`)

Written after **every** task commit, by the executor itself (`<task_commit_protocol>` step 6 in `references/executor-detail.md`). Overwrite-latest — only the most recent state matters. A store row: nothing to commit.

```json
{
  "plan": "61-02",
  "last_completed_task": 3,
  "task_commit_hash": "a1b2c3d",
  "next_task_index": 4,
  "timestamp": "2026-07-13T02:00:00Z"
}
```

Purpose: a continuation agent respawned after this executor dies (with no clean handoff — see PAUSED.json below) reads this row (`gsd-tools plan checkpoint {plan_id}`) to know exactly which task to resume from, without re-deriving state from `git log`.

### PAUSED.json

Written by the **coordinator** (`workflows/execute-phase.md`), not the executor, when an executor death indicates the account's session limit is hit.

```json
{
  "type": "session_limit",
  "reset_time_iso": "2026-07-13T08:00:00Z",
  "phase": 61,
  "plan": "61-02",
  "task_checkpoint": { "...": "last known plan checkpoint row, verbatim" },
  "resume_instruction": "Respawn executor for plan 61-02 from the plan checkpoint's next_task_index once reset_time_iso has passed."
}
```

`type` is `"session_limit"` — a reactive death detection found a session/usage/quota/rate-limit death message with a parseable reset time.

---

## No Executor Self-Stop

Full text lives in `<executor_resilience_protocol>` in `references/executor-detail.md`. An executor never stops or hands back because of context fill: it works until the plan is done and relies on auto-compaction. It still records `plan checkpoint` after every task commit, because a death (crash, session or quota limit) is still possible and a continuation agent resumes from it.

---

## Coordinator-Side Handling (`workflows/execute-phase.md`)

Three entry points, all documented inline in `execute-phase.md` with pointers back here for the schemas:

### 1. Pre-spawn handoff check

Before spawning an executor for any plan, the coordinator checks for an orphaned task checkpoint row (`plan checkpoint {plan_id}`) with no matching SUMMARY.md (a death) from a prior interrupted run of that same plan. If found:

1. Verify the claimed commits actually exist (`git log --oneline --all | grep`) — never trust unverifiable state.
2. Spawn the executor with a `<prior_executor_handoff>` block PREPENDED to the normal spawn prompt.

### 2. `<prior_executor_handoff>` continuation-spawn contract

Injected into the executor's prompt exactly like the existing `<completed_plans_context>` block used for Wave 2+ spawns (see `execute-phase.md`'s `execute_waves` step) — same mechanism, one plan instead of many:

```
<prior_executor_handoff>
A previous executor run on this plan stopped at task {next_task_index - 1} ({reason}).
Do NOT redo these completed tasks — their commits already exist:
{completed_task_commits, one per line, with task names}

Key decisions already made: {key_decisions}
Files already modified: {files_modified}
Resume from task {next_task_index}. {resume_instructions}
</prior_executor_handoff>
```

### 3. Executor death detection

Runs in `execute-phase.md`'s `handle_failure` step, BEFORE the existing retry/debug/escalate ladder. An executor's return means one of:

| Return shape | Meaning | Coordinator action |
|---|---|---|
| `Agent()` threw, or return doesn't parse as PLAN COMPLETE / checkpoint, AND `resilience parse-death` matches with a reset time | Session/quota-limit death | Write PAUSED.json (`type: "session_limit"`). If wait < 30 min: sleep-loop (same pattern as `execute-roadmap.md` 4a) then respawn. If wait >= 30 min or reset time implausible: return `status: "paused_session_limit"` to this coordinator's own caller instead of blocking its own context for hours. |
| Same, but no reset time AND `resilience check-staleness` on the plan checkpoint reports `stale: true` | Context-overflow death, no clean handoff, but committed work exists | Same as pre-spawn handoff — immediate continuation respawn from the plan checkpoint. No waiting; nothing to wait for. |
| Neither of the above | Genuine task-logic failure | Falls through to the existing `execution-state record-failure` retry/debug/escalate ladder, unchanged. |

The wait-vs-bubble-up split (30 minutes) exists because a coordinator sleeping for hours risks becoming the next death itself — better to hand the wait off to whatever is driving this coordinator (the roadmap orchestrator, or the main session) than to block silently.

---

## Config

`.planning/config.json`:

```json
{
  "resilience": {
    "staleness_threshold_minutes": 30
  }
}
```

The key is read via `loadConfig()` in `gsd-tools.js` with the same "top-level key or nested `resilience.*` section" fallback used throughout the config system — `node gsd-tools.js config get staleness_threshold_minutes`.

---

## Relationship to coordinator-level resilience

| | Coordinator death (`execute-roadmap.md` 4a) | Executor death (this document) |
|---|---|---|
| Detected by | Roadmap orchestrator | Phase coordinator (`execute-phase.md`) |
| Granularity | Lifecycle step (discuss/research/plan/execute/verify) | Task index within a single plan |
| Self-stop available | No: detected dead after the fact | No: works until done; detected dead after the fact |
| Resume artifact | Phase checkpoint (store row) | Plan checkpoint (`plan checkpoint`, store row) |
| Wait/respawn pattern | Sleep-loop capped at 6h, always local to the roadmap orchestrator | Same sleep-loop pattern, but bubbles up to the coordinator's own caller if the wait is >= 30 minutes (a phase coordinator has less budget to spend sleeping than the top-level roadmap orchestrator) |

Both layers log distinct `execution-log event --type` values so a post-mortem can tell which layer intervened: coordinator-level events are `coordinator_death_detected` / `auto_resume_spawned` / `death_reset_time_implausible` (unchanged, existing); executor-level events are `executor_clean_interruption` / `executor_death_detected` / `usage_pause_triggered`.

## Lost store

A lost or fresh-clone store is rebuilt by `gsd-tools state migrate`: on an empty store it restores every table from the text dump `.planning/state/*.jsonl` (waivers, checkpoints and events included; open leases are closed and worktree owners cleared, so nothing restored blocks a new dispatch or worktree). A corrupt or foreign-key-torn dump refuses and imports nothing. With no dump it imports the committed STATE.md, ROADMAP.md and a legacy DECISIONS.jsonl, and rows outside those views are not rebuilt (gates that read them fail closed until `deferred add` / `phase checkpoint` is re-run). A merge conflict in a dump file is resolved with `gsd-tools state render` only between lanes of one clone (they share the store); across separate clones `state render` rewrites the dump from the local store and silently drops the other clone's rows, so restore the incoming dump into a fresh store with `state migrate` or merge the files by hand. Commit the dump (`gsd-tools commit ... --files .planning/STATE.md`) before a merge, or the merge aborts on the dirty files. The snapshot `.planning/gsd-state.db` (written at phase and milestone end and by `gsd-tools state snapshot`; a conflict on it is resolved by `state snapshot`) is never read by code. Manual fallback when the dump is unusable: copy it to `<git common dir>/gsd-state.db` with no store open, then run any gsd-tools command.
