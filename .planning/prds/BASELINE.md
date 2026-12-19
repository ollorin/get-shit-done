# PRD Baseline: GSD

Product-level context shared by every PRD of this fork. Each line names its source.

## Market Context

- GSD is developer tooling for AI-assisted software work; users are developers and small teams (source: `.planning/PRODUCT-BRIEF.md`, Target Users).
- Comparable tools keep work state next to the code in git: beads (hash ids `bd-a1b2` so concurrent creators never collide; JSONL export beside a Dolt store) https://github.com/steveyegge/beads; git-bug (operations in git refs, Lamport clocks, no wall-clock ordering) https://raw.githubusercontent.com/git-bug/git-bug/master/doc/design/data-model.md; git-appraise (one JSON item per line in git notes, merged with `cat_sort_uniq`) https://github.com/google/git-appraise.

## Target Markets

- Not market-bound: an open developer tool with no regional distribution or regulated market (source: `.planning/PRODUCT-BRIEF.md`; sibling `prds/done/sqlite-project-state.md`, NFR "Compliance: none").

## Tech Baseline

- Node.js CLI (`get-shit-done/bin/*.js`), one short process per command, no daemon or server (source: `prds/done/sqlite-project-state.md`, Tech Candidates).
- Project state: one SQLite store per clone in the git common dir via better-sqlite3, WAL mode, immediate transactions (source: `get-shit-done/bin/state-store.js` `openStore`, `tx`).
- Git is the only transport and history; the committed text dump `.planning/state/*.jsonl` is the store's git form (source: `get-shit-done/bin/state-store.js` `writeDump`; `get-shit-done/references/resilience.md:136`).

## Non-Functional Baseline

- A state read or write completes in well under 100 ms on a project with 100+ phases (source: `prds/done/sqlite-project-state.md`, NFR Performance).
- No secrets in the store or the dump (source: same, NFR Security).
- Unattended runs never block on a question; defaults are recorded in the decisions ledger (source: `get-shit-done/references/decisions-protocol.md`, Never block).

## Compliance Position

- None beyond developer tooling: no funds, no end-user personal data beyond git author identity already present in commits (source: `prds/done/sqlite-project-state.md`, NFR Compliance).
- Products GSD builds in MVP mode carry store and payment obligations of their own, handled as owner steps: Play closed test of 12 testers for 14 consecutive days for new personal accounts (https://support.google.com/googleplay/android-developer/answer/14151465?hl=en), Play Data safety form outside internal testing (https://support.google.com/googleplay/android-developer/answer/10787469?hl=en), Apple in-app account deletion (https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion), card data kept with a hosted checkout (https://support.stripe.com/questions/what-is-pci-compliance) (source: `prds/pending/mvp-mode.md`, D-c9573e).
