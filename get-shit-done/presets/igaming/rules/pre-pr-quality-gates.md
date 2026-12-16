---
paths:
  - 'scripts/preflight.sh'
  - 'scripts/coverage-gate.ts'
  - 'scripts/update-coverage-baseline.ts'
  - 'apps/api/coverage-targets.json'
  - 'apps/api/coverage-baseline.json'
  - '.github/workflows/**'
  - '.preflight-passed'
---

# Pre-PR Quality Gates — MANDATORY

Applies to: all PRs, all branches, no exceptions

---

## Why This Rule Exists

Skipping integration tests and Charlotte E2E ships untested migrations that fail on `supabase db reset`. No PR goes out without these gates.

## The Rule

**Before opening ANY PR or claiming work is complete, run the local CI preflight:**

```bash
scripts/preflight.sh
```

This single script mirrors `.github/workflows/pr-validation.yml` exactly. It:
- Auto-detects affected projects from git diff
- Runs the **deterministic** gates ONCE (run 1 only): type checks, `deno lint`,
  frontend builds + lint, import-map freshness, RPC insert-order safety,
  env-manifest parity, migration completeness, docs vale/markdownlint, the
  fp/routing/sizing violation ratchet, the `Quality — ESLint Size/Typed Ratchet` stage
  (`pnpm lint:quality` and `scripts/validation/strict-index-ratchet.ts`, `scripts/preflight.sh:614-616`;
  CI job `quality-lint`, `pr-validation.yml:1071`), the migration-security gate, the
  dependency **CVE/OSV scan gate** (`scripts/cve-scan-gate.ts`, wired into
  preflight itself), the MILE-07 flake-prevention gate (`pr-validation.yml:201`), and the
  `next` CVE-waiver tripwire. Static analysis cannot flake, so a second identical run adds only
  wall time.
- Runs the **flake-sensitive** stages TWICE (both passes must be green): unit
  tests + coverage (`test:ci`), the atomic scrubbed integration block, and the
  frontend `nx test` suites — with a `supabase db reset` between the two test
  passes. The test double-run stays LOCKED for now: any stage that passes in
  run 1 and fails in run 2 is recorded as one append-only JSONL line in
  `.planning/preflight-disagreements.jsonl` (stage, run outcomes, best-effort
  failing tests, log path). That file is the evidence base for a future CEO
  decision to relax the test double-run to run-once-plus-retry
  (280-FINDINGS.md) — do not drop the double-run without it.
- Bounds the unit stage (`test:ci` in run 1, `test:ci:nocov` in run 2) at `PREFLIGHT_UNIT_TIMEOUT_S`
  (default 1200 s, both passes; CI's Backend Unit Tests job is capped at 10 min, `pr-validation.yml:159`,
  and a unit stage over 600 s prints a WARN line). A red unit stage, including a timeout, stops that pass
  before integration and frontend tests, so the stack lock is not taken on that path.
- Writes `.preflight-passed` marker that unblocks `git push` — written ONLY
  when run 1 AND the flake-sensitive re-run are fully green

**Flags:**
- `--all` — force all checks regardless of changes
- `--backend` / `--frontend` — scope to one layer
- `--skip-twice` — skips the flake-sensitive second run (NOT PR-ready, for quick local checks only)
- `--stack-only` — migration completeness + integration twice, all scope; no unit, frontend or other Stage A; writes no `.preflight-passed`; excludes `--no-stack` and `--skip-twice`
- `--no-stack` — window-entry gate: Stage A + unit tests with coverage + frontend tests; no stack, lock, DB or
  `.preflight-passed`. Exit 0 = `WINDOW-ENTRY GATE GREEN`, 1 = red; contract at `scripts/preflight.sh:43-57`
  (timeout/CI divergence as in the unit-stage bullet above; signal handling `:115-116`; no host sweep: the `# --no-stack skips the host-wide sweep` branch in `scripts/preflight.sh`, before `header "Backend — Unit Tests (test:ci, matches CI)"`).

**Quality-lint suppressions:** `eslint-quality-suppressions.json` is `{}`, pinned by V2 in `scripts/validation/quality-lint-ratchet.test.ts`; a new hit is fixed, never suppressed.

The "before claiming done" checklist (check/lint/fmt/fp-gate/typecheck/p0-tier-delta) lives in
`CLAUDE.md` → "Before Creating a PR".

### Test cost: one full run per milestone, named sets in phases

The PR-time requirement above applies in full at the milestone PR (Phase 422 pre-PR): preflight twice-green,
Stage A, push marker; that is the milestone's one full run. Within a phase, cost is bounded:

1. **Inside a plan and in fix loops:** run only the affected unit files (`deno task test <file>`;
   `npx nx test <project>` for frontend). In web-app fix loops, `npm run test:related -- <changed-files>` may run only related tests (`vitest related`). Run it from the app dir with app-relative paths. Integration files run through their bucket by name:
   `scripts/run-integration-tests.sh --bucket=<id> <file.integration.test.ts>...`, which uses the bucket's
   exact env and fails if a file is not in that bucket. No full `scripts/preflight.sh` inside a plan.
2. **One named-set run per phase**, on the final phase tree, before the final review, in `captures/gates.txt`:
   the static gates (check, lint, fmt, fp-gate), then only the named sets, never `test_all` or a full
   `scripts/preflight.sh`: the files `node scripts/affected-tests.mjs <base>` prints (always-run set,
   every test the phase added or changed, mapped files and buckets; map in `.planning/config.json`
   `stack.affected.tests`), each existing test file the plans' `<acceptance>` rows cite, and the
   integration files the phase touched. Run each printed unit file `f` as `cd apps/api && deno task test ${f#apps/api/}`
   (a `scripts/` file: `deno test --config apps/api/deno.json --allow-all <f>` from the root, as
   `test:repo-scripts` does). Each integration file runs once, inside its bucket: `scripts/run-integration-tests.sh --bucket=<id> <file>...`
   (one `--bucket=` per run, `run-integration-tests.sh:38`; the prepass runs only when it is the named bucket).
3. **`full: true` still prints only that set;** it means the set is no regression net for the diff, and the
   SUMMARY says so in one line. A selector that exits non-zero is a failed gate: fix its config or base and
   rerun it, never fall back to the full suite. A phase's own money/auth/KYC/RNG tests and mutants always run;
   a regression outside the named sets is caught only by the milestone's full run.
4. **After a fix, rerun only the failed files by name:** the runner prints `Rerun: scripts/run-integration-tests.sh --bucket=<id> <files>`
   on a red bucket. Use that line, appended to the capture. The whole bucket runs once at the phase gate, not per fix. `--skip-twice` is for phase-end and intermediate runs and is never PR-ready;
   only the milestone's two-pass run writes the push marker.
5. **Cheap gates run on their own, early:** `test:ci` coverage for touched libs, `deno check`, lint, fmt, fp-gate.
6. **Window entry:** before a live-window request, `scripts/preflight.sh --no-stack` must be green
   on the merge candidate. Guidance: run it from a throwaway `git worktree` so the working tree
   stays clean (no script enforces this). A red entry gate means no window request.
   Stack-free gates are cleared BEFORE entering the lock, never inside it.
7. **Per-plan buckets while a window is open:** each reviewed plan lands and runs its own bucket
   (`scripts/run-integration-tests.sh --bucket=...`) once, while the lock is held for the window.
   Plans are not batched to phase end; a plan that cannot land alone is split first.

Why: each full preflight is 25+ min under the shared `.tmp/local-stack.lock`; five in one phase
starved a parallel phase for ~60 min. Phase 403's window (12.7 h) lost 4.65 h to reds that needed
no stack (`.planning/fable-review/FABLE-WINDOW-SPEEDUP.md`).

### Additional gates (not in preflight — run manually when applicable)

**Database Migration Verification** (if any migration files changed):
```bash
cd apps/api && npx supabase db reset
```

**UI QA E2E Regression Tests** (`apps/e2e-charlotte`, driver from config; if any UI or API changes):
```bash
cd apps/e2e-charlotte && deno task test:regression
```

## Coverage Gate

**Coverage validation runs automatically in `deno task test:ci` and CI.**

**Per-domain block/warn mode:** `libs/domain`, `libs/rng`, and
`libs/application` are now **block mode** — a threshold miss in any of these three fails CI.
`libs/infrastructure`, `functions`, and `all` remain **warn mode** — a threshold miss only prints
a warning. Independent of mode, **any domain whose LINES coverage measures below its recorded
baseline fails CI** (see baseline-regression below) — warn-mode domains are not exempt from that
check. **BRANCH-axis baseline regressions are reported but do NOT fail CI** — the
one exception, and it applies only to the baseline check, never to a threshold check.

Per-domain thresholds are maintained in `apps/api/coverage-targets.json`:

```json
{
  "default_mode": "warn",
  "domains": {
    "libs/domain": { "mode": "block", "lines": 85, "branch": 70 },
    "libs/application": { "mode": "block", "lines": 75, "branch": 80 },
    "libs/infrastructure": { "mode": "warn", "lines": 70, "branch": 15, "glide_path": [...] },
    "libs/rng": { "mode": "block", "lines": 88, "branch": 90 },
    "functions": { "mode": "warn", "lines": 55, "branch": 20, "glide_path": [...] },
    "all": { "mode": "warn", "lines": 68, "branch": 33 }
  }
}
```

**Baseline-regression detection:** `apps/api/coverage-baseline.json` is a git-tracked, ratchet-up-only
record of each domain's last-measured lines/branch coverage. `scripts/coverage-gate.ts`'s
`evaluateDomain()` compares fresh measurements against this baseline (0.05pp tolerance for
float/rounding noise) and fails CI on a **LINES-axis** drop — regardless of the domain's block/warn
mode. Never manually lower a value in this file to "fix" a failing gate; a real regression must be
fixed at the source.

**Branch-axis baseline regressions are informational only.** A
below-baseline branch measurement is still computed, still surfaced (`branchRegressed` on the
evaluation, an explicit reason line, and `info` in the printed `Regressed` column) — it just does
not set `blocking`. Reason: `deno coverage`'s cross-isolate BRANCH merge is defective and produces
mathematically impossible aggregates (e.g. `auth-schemas.ts` measured
`Branch 0.0% / Line 82.8%` simultaneously). Lines-axis merging is a plain per-line union
and is unaffected, so that axis carries the whole regression guarantee. **This changes only the
baseline check — a block-mode domain that falls below its configured BRANCH target in
`coverage-targets.json` still fails CI exactly as before.** Full rationale, the revert recipe, and
the CEO veto invitation: `docs/testing/coverage-glide-path.md` → "Assumed decisions (CEO to veto)".

`libs/infrastructure` and `functions` carry a dated `glide_path` array (checkpoints toward
eventual block-mode eligibility, with dates through 2027-01-15) — the full narrative, the
"structurally harder" rationale, and the required "Assumed decisions (CEO to veto)" record for
those dates live in `docs/testing/coverage-glide-path.md`. Reaching a domain's final checkpoint
makes it *eligible* for a future phase to flip to block mode — it does not auto-flip it.

**Baseline lifecycle (LOCAL, a PR-committed artifact):**
`coverage-baseline.json` is the ratchet-up-only regression floor. It is **no longer updated by a
CI bot** — the old `update-coverage-baseline` job in `deploy-staging.yml` (which committed a
ratchet back to `main` as `github-actions[bot]`) has been **removed**. That bot-push-to-main was
fragile (needed a write token; 403'd on the repo's read-only default), coupled coverage
bookkeeping to deploying, re-ran the whole suite a third time, and could lock in a fluke-high
measurement.

The floor now moves **only when a human commits it in a PR**:
- The PR-blocking **regression check**: `deno task coverage:gate` runs inside
  `test:ci` (so it fires **locally** in `scripts/preflight.sh` AND in `pr-validation.yml`) and
  fails any change that drops a domain below its recorded floor. It never gets `--allow-write`.
- To **raise** the floor after you legitimately improve coverage, run **`deno task
  coverage:update`** (measures unit-domain coverage the same way the gate does, then ratchets
  `coverage-baseline.json` up-only via the still-pure, unit-tested `ratchetBaseline()` in
  `scripts/update-coverage-baseline.ts`). **Review the diff** and commit the updated
  `coverage-baseline.json` **in the same PR** as the change that earned it. Never hand-edit a value
  downward; if real coverage regresses, fix the regression, don't lower the floor.
- **Deleting redundant tests is allowed** when the floor still holds, or when the uncovered lines are
  a pure barrel (only `export ... from` statements). The reviewed exclusion list is `apps/api/coverage-barrels.json`, applied by `excludeLcovFiles` (the gate's lcov) and `coverageArgs` (`deno coverage --exclude`) in `apps/api/scripts/coverage-barrels.ts`; until a barrel is listed there, deleting a test must not drop a domain below its baseline.

Run coverage locally:
```bash
cd apps/api
deno task test:ci              # Unit tests + coverage collection + coverage:gate (blocking for libs/domain, libs/rng, libs/application)
deno task coverage:gate        # Check thresholds (per-domain block/warn) + baseline regression only
deno task coverage:update      # Ratchet coverage-baseline.json up-only; review the diff, commit it IN YOUR PR
deno task coverage:report      # Generate full HTML report
```

For the hardening plan, see `.planning/phases/270-coverage-gate-hardening/` and
`docs/testing/coverage-glide-path.md`.

## Enforcement

- There is NO "open PR anyway" escape hatch
- There is NO "I'll fix it after the PR" path
- Claiming "tests pass" without actually running them is never acceptable
- Each gate must produce visible output proving it ran and passed
- The `git push` hook blocks unless `.preflight-passed` marker exists (< 30 min old). Only the full two-pass run writes it (`touch "$REPO_ROOT/.preflight-passed"` in the `header "RUN 2 (flake-sensitive re-run)"` block of `scripts/preflight.sh`; `--skip-twice` exits inside the `if $SKIP_TWICE; then` block that precedes `header "Database Reset (between runs)"`, first), so a phase-end single pass needs a full two-pass run before any push.
