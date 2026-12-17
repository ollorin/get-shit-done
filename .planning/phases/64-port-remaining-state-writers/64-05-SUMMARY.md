# 64-05 Summary

- 64-NEWPROJ: `workflows/new-project.md:1086` already runs `state migrate` after STATE.md and ROADMAP.md are written (no change).
- 64-ROLLOUT: `adoptState(cwd)` (gsd-tools.js, exported) skips a project with no STATE.md or with `view:STATE.md` in the store; otherwise it calls `migrateState` and `renderViews`. `applyProject` (project-upgrade.js) calls it first; a refusal is that project's `FAILED` line before any write, the others continue; rendered views join the commit paths. A second run changes nothing.
- Test: `project-upgrade.test.js` "a pre-store project is migrated...".
- 64-03 leftover: `run-selected-specs.mjs` reads the Binding decisions table of the rendered `.planning/DECISIONS.md` (the preset script has no path to gsd-tools or the store); comment in `review-record.mjs` and `pre-pr-gates.md` updated; `preset-affected.test.js` writes the view.
- `npm test`: 3410 pass, 0 fail.

## Self-Check: PASSED
