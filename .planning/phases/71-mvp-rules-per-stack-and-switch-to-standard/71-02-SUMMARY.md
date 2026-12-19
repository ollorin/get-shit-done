---
phase: 71-mvp-rules-per-stack-and-switch-to-standard
plan: 02
requirements-completed: [MILE-61, MILE-65]
ui_qa_ran: false  # preset files, CLI and workflow text; no rendered files
---

# 71-02 Summary: MVP deploys the base overlay, the stack packs and offers base alone

An MVP project deploys `base` with `.claude/rules/mvp-overlay.md`; `project sync` after the switch to `standard` deletes the unedited overlay; igaming is refused and never offered in MVP; stack packs (`flutter`, `supabase`) install through `pack install`, selected by their shipped descriptions in new-project 5.6.

## Commits

- `54961ad7` feat(71-02): file `mode` key, `projectModeOf`, `MVP_PRESETS`, MVP refusal and offer (`project-deploy-render.js`, `project-deploy.js`, `project-context.js`, `gsd-tools.js`, `package.json`)
- `cc6e88f3` feat(71-02): overlay rule, `mode: "mvp"` preset entry, CLAUDE.md mode line, README row
- `6d27c759` feat(71-02): flutter and supabase packs, new-project MVP step

## Test Delta

added: 1 (`get-shit-done/bin/project-mvp-rules.test.js`, 18 cases, in `package.json` test script)
updated: 2 (`project-deploy-render.test.js` pinned entry shape gains `mode: null`; `preset-base.test.js` 3.1 preset.json list gains the overlay entry)
merged: 0
deleted: 0

| DISPOSITION | file | covered by |
|---|---|---|
| ADD | get-shit-done/bin/project-mvp-rules.test.js | new: no existing test owns the mode gate, the MVP offer or the packs |
| UPDATE | get-shit-done/bin/project-deploy-render.test.js:104-105 | pinned entry shape |
| UPDATE | get-shit-done/bin/preset-base.test.js:113 | hand-written preset.json list |

## Acceptance rows

- SC1, per-stack deploy: `stack packs by description` and `an MVP deploy plus the selected packs equals...` (Cloudflare, Next.js+Supabase+Redis, Flutter+Supabase, Flutter).
- SC1, pack install: `pack install copies only its rule file...`.
- SC2, overlay only in mvp: `the overlay deploys only when project.mode is exactly mvp`.
- SC2, switch removes the overlay: `switching to standard and syncing...`; the changed-file set is the overlay, its mirror, CLAUDE.md and its mirror, config and manifest; CLAUDE.md differs only in the mode line.
- SC2, edited overlay kept: `an edited overlay is kept by sync...` (report action `orphan`).
- SC2, mode line: `CLAUDE.md names the mode in one line...`.
- Overlay never relaxes security: `never over a security rule` and `handler-correctness.md` named.
- Agnostic: overlay and pack texts have no term hit; injected `payment` / `wallet` reported.
- A-n1v25v: `MVP_PRESETS is base alone`, `init new-project ... offers base alone`, `project init refuses igaming in mvp` (exact reason).
- Workflow: new-project 5.6 names `Stack rules for` and `pack install <name>`; `scripts/agnostic-lint.js check` rc 0.

## Verification

- Red before green, per task: `captures/71-02-task1-red.txt` (7 fail, pre-change tree); `captures/71-02-task2-red.txt` (6 of 13 fail at the Task 1 commit in a throwaway worktree); `captures/71-02-task3-red.txt` (5 of 18 fail at the Task 2 commit, throwaway worktree). Green: `captures/71-02-task{1,2,3}-green.txt`.
- Final set (run on the final tree): `project-mvp-rules`, `project-deploy-render`, `project-deploy`, `project-deploy-manifest`, `project-upgrade`, `project-context`, `project-pack`, `profile-doctor-checks`, `preset-base`, `scripts/agnostic-lint.test.js`, `tests/reference-sweep.test.js`: 269 pass, 0 fail.
- `node scripts/agnostic-lint.js check`: rc 0. `gsd-tools verify form 71 --plans-only`: passed. `node --check` on each edited `.js`: clean.
- Not run: the pre-PR gate and the profile's `typecheck`, `lint`, `format` commands (plan: no full gate inside a plan; those profile commands name scripts absent from this tree).

## Deviations from Plan

**1. [Rule 1 - Bug] MVP_PRESETS lives in `project-deploy-render.js`, not `project-context.js`**
- Found during: Task 1. `project-deploy.js` importing `project-context.js` created a require cycle (`project-context` to `project-profile` to `project-deploy`): `validateProfile` was undefined at runtime and `init new-project` printed nothing.
- Fix: the single owner is the leaf module `project-deploy-render.js`; `project-context.js` and `project-deploy.js` import it from there.

**2. [Rule 2 - Missing] Overlay text omits internal decision IDs**
- The plan asked the overlay to state the D-c9573e and D-d35hge rules. The shipped text states the rules without the IDs, so the rule reads the same in any project.

**3. [Rule 3 - Blocking] Two existing pinned lists extended**
- `project-deploy-render.test.js` pinned file entry shape (plan allowed extension); `preset-base.test.js` 3.1 preset.json list (plan named it). The standard-mode deployed lists are unchanged because the overlay ships only in MVP.

## Notes

- `ui_qa_ran: false`: no rendered files produced.
- `plan complete` and STATE.md/ROADMAP.md were not updated (per the dispatch brief).
- Commits landed on the checked-out branch `feature/mvp-mode`.
- Commit trailer: Claude Haiku 5.5 per the system attribution reminder; the dispatch brief named Sonnet 5.5.

## Self-Check: PASSED
