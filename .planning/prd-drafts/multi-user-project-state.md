# PRD draft: Multi-user project state

Status: draft (owner approved the direction 2026-12-18; run `/gsd:prd-v2` on this file to mature it, then `/gsd:new-milestone`).
Depends on: v1.16.0 SQLite Project State (merged).

## Problem

v1.16.0 keeps one SQLite store per clone (in the git common dir) and a sorted text dump `.planning/state/*.jsonl` in git. That is correct for one person running parallel agents on one machine. With two or more people on one project it loses or duplicates data:

1. The local store does not see a dump pulled from another person; the next local write rewrites the dump and silently drops their rows.
2. The documented dump-conflict resolution (`state render`) rewrites the dump from the local store, dropping the other side (66-REVIEW F-66-5).
3. Ids collide across clones: run events use integer autoincrement ids; decisions use D-NN / A-NN sequences.
4. Leases and file claims are per machine, so two people can take the same phase.

## Goal

Two or more people can work on one GSD project through ordinary git (pull, merge, push) without losing or duplicating state. No server. Simple, no over-engineering.

## Proposed approach

1. **Dump is the source of truth, the store is a local cache.** On every store open, compare the hash of the dump in the working tree with the hash of the last dump this store wrote; if it changed (pull, merge, checkout), import the dump first (merge rows) before any read or write.
2. **`merge=union` for `.planning/state/*.jsonl`** (built into git, no driver setup). Import collapses rows with the same key: append-only tables (events, decisions) are a union; mutable rows (phase status) take the newer `updated_at`; a true conflict (both sides changed the same row) is reported, never dropped silently.
3. **Clone-unique ids.** Random ids (ULID) for events and internal keys; human ids (D-NN, A-NN) stay readable and are renumbered on a collision at import (or carry an author prefix; decide in the PRD).
4. **Machine-local rows stay out of the dump.** Leases join worktrees (already excluded).
5. **Cross-person coordination through git.** Taking a phase writes an owner field into the dump and is pushed at once; first push wins. No shared lock service.

## Also in scope (found during the v1.16.0 rollout, 2026-12-18)

- `roadmap next` took ~2.5 minutes on igaming-platform (61 phases, large history): it runs `git log HEAD -F --grep <phase>-` once per phase to find tagged commits. Read the phase/plan completion from the store (64 already records plan completion and verdicts there) or run one `git log` for all phases, so it answers in about a second.
- `roadmap next` logs a `phase_start` event even when the caller only inspects the next action; a read-only probe should not write the store (or the event is idempotent per phase start).

## Out of scope

A shared database server (Postgres or similar) and real-time sync. Revisit only if a real team needs concurrent edits without git merges.

## Acceptance (draft)

- Two clones each add decisions, events and phase status changes, push and pull in both orders: after both pulls both stores and dumps are identical and contain every row.
- A same-row conflict is reported with both values and a command to resolve it.
- No id collision across clones in that scenario.
- Leases never appear in the dump.
- `npm test` green; net code change small.
