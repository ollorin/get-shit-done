# 65-02 Summary: worktree registry and reaper

- Store migration v3 `worktrees`; new `get-shit-done/bin/worktrees.js` (add, remove, reap; ~110 lines); `case 'worktree'` in gsd-tools.js; dispatch-lease exports `ownerOf, detectOwner, ownerGone` (reused, not copied).
- execute-phase.md and execute-roadmap.md use `worktree add|remove` and run `worktree reap` at start; raw `git worktree`/`git branch` prose removed from execute-phase.md. complete-milestone.md still deletes milestone (not `wt/`) branches; not a worktree path.
- plan-worktree.test.js rewritten (6 cases: procedure, reap clean, keep dirty/unmerged, rerun adopt/attach, concurrent add, remove guards); schema pins now 3.
- `npm test`: 3414 pass, 0 fail.
- ui_qa_ran: false  # infrastructure only

## Self-Check: PASSED
