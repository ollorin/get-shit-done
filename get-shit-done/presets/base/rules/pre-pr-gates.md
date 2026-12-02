# Pre-PR gates

## The Rule

**Before opening ANY PR or claiming work is complete, run the local pre-PR gate:**

```bash
{{stack.commands.pre_pr_gate}}
```

This single script mirrors the project's pull-request validation workflow. It:

- Runs stage 1 ONCE: the type check (`stack.commands.typecheck`) and lint (`stack.commands.lint`). Static analysis cannot flake, so a second identical run adds only wall time. Red here stops the gate before the test stage.
- Runs stage 2, the test suite (`stack.commands.test_all`), ONCE. Red here stops the gate before stage 3. `.planning/pre-pr-disagreements.jsonl` is history from the earlier double run; nothing writes it any more.
- Keeps the full output of every check in `.tmp/pre-pr-gate/<N>-<check id>.log` (N is the check's order in the run) (cleared at the start of each run, ignored by git); read the failing lines there, not the console tail.
- Runs stage 3 ONCE: each `stack.gates[].run`, in profile order. The script does not reset a local stack between runs; a project that needs a doubled integration or UI suite makes it part of `stack.commands.test_all`. A command key that is unset, or a `stack.gates` entry without a non-empty `id` and `run`, prints `NOT CONFIGURED` and fails the gate before anything runs. An explicit `none` or `null` for `typecheck`, `lint` or `test_all` (no code yet) is skipped with a `WARNING ... not configured yet` line and the final line reads `PASSED, BUT NOT CONFIGURED (skipped): ...`.
- Writes the pre-PR marker in the git directory of the worktree that unblocks `git push`. It is written ONLY when every stage is green.

The "before claiming done" checklist (check, lint, format, style gate, type check) lives in the project's CLAUDE.md under "Before Creating a PR".

### Test cost: where the gate runs (phases and plans)

The PR-time requirement above is unchanged. Earlier in a phase, cost is bounded:

1. **Inside a plan and in fix loops:** run only the affected test files (`stack.commands.test_file`, with the `{file}` placeholder), once. No full pre-PR gate inside a plan.
2. **One gate run per phase**, on the final phase tree, before the final phase review: the static checks plus only the tests that `scripts/affected-tests.mjs` prints for the phase base (config `stack.affected.tests`: the always-run set, every test the phase added or changed, and the mapped files) and the existing test files the plans' acceptance rows cite, and the UI specs of `node scripts/run-selected-specs.mjs {phase_dir}/captures/ui-selection.txt -- <UI QA command>`: the `stack.affected.specs` selection over the record's `base:` (the always-run set, every changed spec, the specs that import a changed file, the specs that name the route of a page reaching it, and the named buckets a rule widens to; `selectAffected`, `scripts/lib/affected.mjs:172`) plus the specs one review agent added with a reason (`add:` lines, `parseSelectionRecord`, `:213`; it only adds, `planRun`, `:226`). The run prints RUN and NOT RUN lists. After a fix, rerun only the failed file or bucket.
3. **That run is never the full test suite.** A test selector `full: true` (a fallback or unmapped path) prints the same narrow set; it means the set is no regression net for the diff, and the phase SUMMARY says so. For UI specs `full: true` (a harness path in `stack.affected.specs.fallback`, or a file it imports, or a path no rule places) runs every spec (`planRun`, `scripts/lib/affected.mjs:229`). A selector that fails, including a source change that selects nothing (`scripts/lib/affected.mjs:206`), is a failed gate to fix, not a reason to run everything. Accepted trade-off: a regression outside the named sets, on an authentication, security or other risk-domain path included, is caught only at the milestone PR, and a UI regression there only when the milestone selection reaches its spec; a risk-domain phase's own tests always run.
4. **The milestone PR runs the full pre-PR gate**, once, on the final tree. It is mandatory, it is the only full run of the test suite, and it is the only run that writes the pre-PR marker. Its UI QA gate runs `scripts/run-selected-specs.mjs` on the milestone record (`base:` the base branch, reviewed once at milestone end), not every spec; before it, every phase's `captures/ui-selection.txt` run must be green in its `captures/gates.txt`. The whole UI suite runs only when the owner runs the UI QA command by hand.
5. **Cheap gates run on their own, early:** the type check, lint, formatting and the style gate.

Why: each full gate run holds the shared stack lock for a long time. Five full runs in one phase starved a parallel phase for about an hour.

## Enforcement

- There is NO "open PR anyway" escape hatch.
- There is NO "I'll fix it after the PR" path.
- Claiming "tests pass" without actually running them is never acceptable.
- Each gate must produce visible output proving it ran and passed.
- The `git push` hook blocks unless the pre-PR marker exists in the git directory and is less than 30 minutes old.

## Advisory check

`node scripts/validation/freshness-tracker.mjs --map '<doc glob>=<code glob>,...'` lists documentation older than the code it describes. It is warn-only (exit 0 always), so it is not in `stack.gates[]`; run it before a docs-heavy change and update the stale pages it names.
