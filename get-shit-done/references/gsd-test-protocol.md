<overview>
The GSD test protocol defines what test evidence is required per phase type and how that evidence
must appear in SUMMARY.md. Every executed plan that touches source code MUST include test evidence
in its SUMMARY.md. Missing evidence is a verification gap.

This reference is used by:
- `gsd-executor` agents when writing SUMMARY.md
- `gsd-verifier` agents when checking whether a phase produced adequate test evidence
- The `open-pr` command pre-flight check
</overview>

<evidence_tiers>

## Test Evidence Tiers

| Tier | Label | Required for |
|------|-------|--------------|
| T1 | Unit tests | Domain logic, application services, utility functions |
| T2 | Integration tests | API routes, database queries, RPC calls |
| T3 | UI QA | UI phases — any phase touching .tsx/.jsx files |
| T4 | E2E flows | Cross-layer user flows defined in plan frontmatter |

</evidence_tiers>

<evidence_by_phase_type>

## Evidence Requirements by Phase Type

### Backend — Domain/Application/Infrastructure (`functions/`, `libs/`)

**Minimum required:** T1 (unit tests)

**Selected test runs:** the phase-end selection (`scripts/affected-tests.mjs`) follows import aliases where `derive` is on: import maps, workspace members (root `imports`, member `name`/`exports`), tsconfig `paths` and package.json `workspaces` are read by the ts adapter, and `derive.aliases` of the selector config wins over them; a file under no workspace member config (a repo-root script run with `--config`) gets no aliases from the reader, so list them in `derive.aliases` (`scripts/lib/adapters/aliases.mjs`).

```markdown
## Test Evidence

**Unit tests:** the `test_all` command from `stack_commands` — 12/12 passing
Command: the `test_all` command from `stack_commands`
Output: `12 tests passed, 0 failed`
```

If the plan adds or modifies database queries or API routes, T2 is also required:

```markdown
**Integration tests:** the integration gate in `stack.gates[]` — 5/5 passing
Command: the integration gate in `stack.gates[]`
Output: `5 tests passed, 0 failed`
```

### Frontend UI (`stack.paths.frontends`)

**Minimum required:** T3 (UI QA)

```markdown
## Test Evidence

**UI QA:** Passed — 0 issues found
Mode: ui-qa, Round: 1
Flows tested: settings form, history tab, limit removal
```

If the frontend phase has e2e_flows in the plan frontmatter, T4 is also required.

### Infrastructure-only (migrations, config, CI changes)

**Minimum required:** Verification command output

```markdown
## Test Evidence

**Migration verification:** the database reset in `stack.services[]` — completed successfully
**Type check:** npx tsc --noEmit — 0 errors
```

### GSD Workflow / Tooling Changes (`~/get-shit-done/`)

**Minimum required:** Dry-run or equivalent verification

```markdown
## Test Evidence

**Dry-run verification:** Command tested with --dry-run flag
**Installation verification:** install script run, files propagated to ~/.claude/
**Gate test:** the pre-PR command (`stack.commands.pre_pr_gate` caller) with its dry-run flag, without the pass marker → rejected as expected
```

</evidence_by_phase_type>

<summary_md_format>

## SUMMARY.md Test Evidence Section

Every SUMMARY.md MUST include a `## Test Evidence` section. Structure:

```markdown
## Test Evidence

| Check | Command | Result |
|-------|---------|--------|
| Unit tests | the `test_all` command from `stack_commands` | 12/12 passing |
| Integration tests | the integration gate in `stack.gates[]` | 5/5 passing |
| Type check | `npx tsc --noEmit` | 0 errors |
| Lint | `npm run lint` | 0 warnings |
| FP lint | `bash scripts/fp-lint.sh` | 0 violations |
```

**Mandatory fields:**
- At least one row matching the phase type requirements above
- Result column must be concrete: `N/N passing`, `0 errors`, `PASSED`, never `OK` or `Done`

**If tests were skipped with justification:**
```markdown
## Test Evidence

Unit tests: skipped — infrastructure-only change (migration file only, no logic code)
Verification: the database reset in `stack.services[]` completed without errors
```

Justification must be specific. "No tests needed" is never acceptable.

</summary_md_format>

<gsd_executor_instructions>

## Instructions for gsd-executor Agents

When writing SUMMARY.md after plan execution:

1. **Identify the phase type** from the plan's objective and files modified
2. **Select the minimum evidence tier** from the table above
3. **Run the required check** and capture output
4. **Include the `## Test Evidence` section** in SUMMARY.md with concrete results

If a required check fails:
- Do NOT write a passing SUMMARY.md
- Report the failure with the full error output
- The plan is NOT complete until tests pass

If infrastructure prevents running tests (e.g., the database service in `stack.services[]` not running for integration tests):
- Document the blocker in SUMMARY.md under `## Test Evidence`
- Note what would be run when the blocker is resolved
- The verifier will flag this as a gap requiring human verification

</gsd_executor_instructions>

<test_cost_rule>

## Test cost: one full run per milestone, named sets everywhere else

Canonical statement; agents point here. Project rules name the exact commands.

1. Inside a plan and in fix loops run only the affected (in a fix loop: the failed and affected) test FILES through the profile's single-file command (`stack.commands.test_file`), once. A whole bucket or suite runs once, at the phase gate (item 2); a whole-bucket run anywhere else needs a reason stated in the capture (the selector cannot decide, or the fix touched a harness or shared path). No full pre-PR gate run inside a plan.
2. ONE run per phase (`mechanical_gates` of `execute-phase.md`, into `{phase_dir}/captures/gates.txt`) on the final tree before the final review: the static gates (type check, lint, format, style gate and every `stack.gates[]` entry that runs no test or UI suite), then the test files `node scripts/affected-tests.mjs {phase base}` prints (the always-run set, every test the phase diff added or changed, and the files the map selects; each printed bucket runs as `--bucket=<name>`), plus each existing test file the phase plans' `<acceptance>` rows cite, then the UI specs of `node scripts/run-selected-specs.mjs {phase_dir}/captures/ui-selection.txt -- <UI QA gate command>`: the `stack.affected.specs` selection (changed specs, specs importing a changed file, specs naming the route of a page that reaches it, and, only where the profile sets them, the `always_run` set and the named buckets a rule widens to; `scripts/lib/affected.mjs` `selectAffected`) plus the specs one review agent added, each with a reason. Where the profile sets a `budget`, a run above it needs one `keep: <spec> # <changed path>: <behaviour>` line per extra spec (a run widened by harness paths through `bucket_files`: one line naming each widening path) or an owner `scope:` decision (a bare `review: ok` is refused) (a test that only passes through a changed screen waits for the milestone run through such a `scope:`: `ui-test-cost` rule, "Choosing tests for a run" item 2), and `<record>.selection.json` (for tests: `node scripts/affected-tests.mjs {phase base} <record>` under `stack.affected.tests.budget`, writing `<record>.tests.selection.json` with the same keys, plus `groups` (needed, ungrouped) and `added` (`added_by`: `always_run` or `smoke`, counted apart from the budget) where `stack.affected.tests.groups` is set; HEAD sha, a sha256 of the selector config, selected specs, per-path why, hub, the cut candidates per path with the cap, and the budget outcome) is kept beside the record. The final review reads that capture and re-runs nothing.
3. That phase run is never the full test suite; the full run belongs only to the pre-PR gate. A test selector's `full: true` (a fallback or unmapped path, `scripts/lib/affected.mjs` `selectAffected`) still prints only that set, except under `kind: "integration"` or a `cost` rule, where it prints the whole suite (`wholeSuite: true`; keys: base `pre-pr-gates` rule, item 3); it means the set is no regression net for the diff, and the capture and the SUMMARY say so in one line; a widening to every bucket while a candidate lies in no `bucket_files` regex is the whole suite too, a changed SQL object selects its callers transitively (`sql` edge only), and an unreadable SQL body or an endpoint a migration calls over http widens, the reason printed (`pre-pr-gates` item 3). A UI selection never runs every spec: with `bucket_files` set, a harness path or a path no rule places widens to every named bucket (`selectAffected`, `scripts/lib/affected.mjs`) (when the named buckets cover every spec, that is every spec, listed by name with the reason); without it the selection is `full: true` and runs as it is, and the capture and SUMMARY say the set is no regression net (`planRun`); a file a harness path imports selects only the specs that import it; a `package.json` change confined to `devDependencies` is no harness change unless a changed package is one a spec imports (the UI driver), a `dependencies` or `overrides` change is one (`pinOnlyManifest`, `scripts/lib/adapters/ts.mjs`); an empty run starts no UI command (`scripts/run-selected-specs.mjs`, the empty-run branch). A selector that exits non-zero, an empty selection for source changes included, is a failed gate: fix its config or base and rerun it, never fall back to the full suite. Trade-off, accepted by the owner: a regression outside the named sets, on a risk-domain path (authentication, security and every risk domain of the brief) included, is caught only by the milestone's full test run, and a UI regression outside the phase's flows only by the milestone's whole UI run; a risk-domain phase's own tests (its changed tests and its acceptance rows) always run.
4. After a fix (to a red run, a review finding or a verifier gap, whether the earlier run was green or red), rerun only (a) exactly the test files and UI specs that failed, by name, read from that run's log in the capture (the runner's failed list or its last-failed option, the failing file names of the unit runner), and (b) the tests covering the files the fix changed: `node scripts/affected-tests.mjs <fix parent sha>` through `test_file`, and for specs a record `base: <fix parent sha>`, `review: add`, one `add: <failed spec> # failed` line each, run with `scripts/run-selected-specs.mjs`. (c) Never the whole selection again: it reruns only when that selector widens on the fix's paths (a harness or shared path), else once at the next phase gate on the final tree. Append the rerun to the capture; every test that failed is shown green by name, and none is called flaky or pre-existing without that rerun. The milestone PR runs the full pre-PR gate (`stack.commands.pre_pr_gate`) once on the final tree; it is the only full test run and alone writes the push marker. A red gate prints each failed test file with its one-file command (a runner's `Rerun:` line is printed as information only and never executed: base `pre-pr-gates` rule, Runner contract): after the fix run those, then the gate again; on an unchanged tree the gate reruns only the failed files and carries the recorded passes, any change runs it in full (base `pre-pr-gates` rule). Its UI QA gate runs the whole UI suite once on the final tree, the milestone's only full UI run; only an owner decision narrows it, through a record's `scope:` line (`ownerDecision`, `scripts/lib/affected.mjs`). There is no "tests green twice" pass.
5. Cheap gates run on their own and early: test coverage for touched libs, type check, lint, format, and every gate in `stack.gates[]` that runs no test suite.

Reason: a full pre-PR gate run is 25+ min under the shared stack lock (a full UI suite far longer), and the selector printed `full: true` on every phase of a milestone whose diffs all touch migrations, risk paths or test helpers.

</test_cost_rule>

<verifier_instructions>

## Instructions for gsd-verifier Agents

When verifying a phase, check the `## Test Evidence` section in each SUMMARY.md:

1. **Does the section exist?** If absent: gap — `missing_test_evidence`
2. **Does it match the required tier?** If unit test phase has no unit test output: gap — `insufficient_test_evidence`
3. **Are results concrete?** `12/12 passing` is concrete. `OK` is not: gap — `non_specific_test_evidence`
4. **For UI phases: did UI QA run?** If UI source files in key-files but no UI QA row: gap — `missing_ui_qa` (legacy alias `missing_charlotte_qa`, emitted alongside for one release)

Report all gaps in VERIFICATION.md under `## Gaps`.

</verifier_instructions>
