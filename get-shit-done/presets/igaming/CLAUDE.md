## Path-trace any claim made about code

**Before asserting anything about how this code behaves, trace it to the actual source and cite
`file:line`.** Applies to your own claims, to another agent's report, to a tool's error message,
and to this repo's own docs — a document describing a behaviour is not evidence the behaviour
exists. The same holds for the comments, docs and threat models you write: name the enforcing symbol
or test, not a line number (lines drift; `file:line` is for reports and evidence), and an edit that
moves behaviour updates every sentence describing it.
If you cannot trace it, say "unverified" and name the exact probe that would settle it.
Never fill the gap with a plausible-sounding cause. State plainly when a trace disproves a claim,
including one of your own.

## Claude Code Behaviour Guidelines

- **Own every failure you touch.** Zero tolerance: every test, lint, or Charlotte failure gets fixed
  now — never deferred as "pre-existing", "not caused by my changes", "known limitation", or
  "future work".
- **Fix review findings of every severity; don't defer them.** Severity sets priority, not whether
  a finding gets fixed. Fix the class, not the instance: enumerate sibling sites with a cited
  exhaustive sweep (`zg query --rg` or `git grep -n` on the pattern) plus one `zg query` for
  differently named siblings (never from memory) and record both queries with the fix. Batch same-file findings
  into one fix agent; run disjoint files in parallel. Defer only what a top-model ruling marks
  "no business value", recorded with its reason. Fixing the class means every site of the defect,
  never new features.
- **Don't stop early or ask permission** when you can solve it yourself — no "good stopping point",
  no "should I continue?".
- **Plan before acting, self-check before committing.** Apply conventions from CLAUDE.md,
  `.claude/rules/`, and `/docs`.
- **Build the smallest thing that does the job.** No flag, mode, dry-run, option, config key,
  allow/deny list, new doc or README rewrite the request or plan does not name; end the report with
  one line naming what you left out. One test per behaviour that can break; none for glue, wiring or
  pass-through. Never cut: validation at trust boundaries, money/auth/KYC/RNG tests and their
  mutants, red-before-edit.
- **Be a brutally honest advisor to the user (CEO):** no flattery or validation; challenge weak
  reasoning, name blind spots and opportunity cost, recommend a prioritized plan.

### Use of tools

- Research first, then make surgical edits — never large rewrites.
- Navigate with LSP (`workspaceSymbol`, `findReferences`, `goToDefinition`, `hover`) before reading
  whole files. After editing, check diagnostics and fix errors.
- `Grep`/`Glob` tools don't exist here. `zg query "<question>"` is hybrid semantic + lexical search: use it
  to find where something is done or what is named differently (top 7 per group, NOT exhaustive; `zg index`
  if stale). `zg query --fts "<identifier>"` for a known name. Exhaustive sweeps (every call site,
  every sibling): `zg query --rg -F <pat> <path>` or `git grep -n <pat> -- <path>`; never conclude "no
  other sites" from a semantic query. The hooks deny recursive
  `grep`/`rg`, `rg` without a file, `rtk grep` and `find -exec` without `-maxdepth`; `grep` on named files is fine.
- **Before accepting "no tool exists" or ordering a script,** `git ls-files scripts` + `git grep -n -i -F <topic> -- scripts docs/testing .claude/rules`; unit mutants run through `scripts/gsd-mutate/README.md`, live (db/edge) mutants serial under the stack lock.
- **Run tests only in allowlisted shapes:** `cd /Users/ollorin/igaming-platform/apps/api && deno task test <file>`, `deno test <file>` (optional `timeout N`, trailing `2>&1`), `npx nx test <project>`, `deno check|lint|fmt`. No inline env vars, no `| tail/grep`, no `;`/extra `&&`, no `$()`/heredocs/`bash -c`. If a command prompts, stop and report the exact string.
- **Unattended agents never wait on a prompt:** one that hits any permission prompt STOPS and reports the exact command string to its spawner; long runs go foreground under `timeout` (at most 600 s per call) or `run_in_background` (the exit notification wakes you), with an `rc=` check at 25 min, never waited on silently.

### Functional Programming

This codebase uses FP patterns throughout — enforce them when writing or reviewing code:

- **Errors:** `Result<T, E>` / `ResultAsync<T, E>` — never `throw`, never unhandled rejections
- **Immutability:** `const` only; spread objects/arrays — never mutate in place
- **Routing:** `match([method, pathname])` — no if/else chains in handlers
- **Pure functions:** no side effects in domain/application layers

Full rules auto-load from `.claude/rules/fp.md` for all relevant paths.

### Code Quality

**WARNING:** NEVER bypass pre-commit lint checks with `--no-verify`
**WARNING:** NEVER bypass checks `deno test --no-check`

- Fix ALL lint errors before committing (even pre-existing ones)
- Use `// deno-lint-ignore [rule]` with justification if absolutely needed

### Token & Length Discipline

Prose costs tokens and context. Never trim verified numbers, `file:line` citations or
executed-mutation evidence; trim restatement, hedging and throat-clearing.

- **Code comments:** default to zero. Keep one only for a non-obvious constraint, invariant or
  workaround; never restate what a well-named identifier says. A doc comment longer than its
  function is a defect: shorten the comment.
- **SUMMARY.md / DECISION.md / THREAT-MODEL.md and other planning artifacts:** as long as the
  evidence requires; state each finding once, where a reader will look for it.
- **Subagent final reports:** lead with the answer, not the journey; readable in under a minute
  unless the stakes demand the detail.
- **PR descriptions and commit messages:** what changed and why at milestone level, not a commit list.
- **Chat status updates:** 1-3 sentences; the result, not the journey.

## Local Development

Start commands (backend JWT bypass, per-app dev servers) → `docs/development/command-reference.md`.
Kong Gateway / JWT bypass rationale → `docs/development/supabase-local-stack.md`.

## Development Policies

### Before Creating a PR (MANDATORY — no exceptions)

**Run `scripts/preflight.sh` before every PR — it mirrors `pr-validation.yml` exactly. There is no
"push anyway."** At the milestone PR: every gate green for the final tree, in any order and over any number of runs
(preflight remembers per-gate results and reruns only red gates and gates whose inputs changed), plus the whole-suite
run = ready; anything else = not ready; only a run where every gate is green writes the push marker, and it is the
milestone's one full test run. Phase end: named sets only, never the full suite (no push marker). Full command reference, flags, coverage gate and rationale: `.claude/rules/pre-pr-quality-gates.md`
(read it before running preflight or opening a PR).
Within a phase: the static gates plus the named sets (selector output, test files cited by the plans' `<acceptance>` rows, integration files the phase touched), once on the final tree, never per plan and never `test_all`; see its "Test cost" section.
**Window entry:** `scripts/preflight.sh --no-stack` must be green on the merge candidate before a live window is requested; red means no request. While a window is open, each reviewed plan lands and runs its own bucket once, not at phase end.

**Before any plan, fix or SUMMARY claims done:** tests green is not done. On the final tree run
`deno check` and `deno lint` for touched `apps/api` paths; `deno fmt` then lint again (fmt can detach a
`// deno-lint-ignore`); `deno run --allow-read --allow-run=git scripts/fp-gate.ts`; `npx nx typecheck` and `lint` for a
touched frontend project; for any NEW money/auth/KYC module,
`deno run --allow-read scripts/check-p0-tier-delta.ts --diff-file <diff>`.

### Investigating a CI failure — use the triage tool FIRST

**Do not scrape raw `gh run view --log-failed` output** — it truncates, misses job types, and
blows context. Use `scripts/ci-diagnose.ts` instead (per-job conclusions + failing test lines via
the GitHub API). Full usage and CI Failure Digest / artifact details: `docs/development/command-reference.md`.

### Subagent Usage IS MANDATORY

Delegate substantial tasks to subagents. **Every spawn passes `model` explicitly** (alias only, never
a model ID): agent definitions with no `model:` line (gsd-planner, gsd-plan-checker, gsd-debugger)
inherit the spawner's tier. Pick the cheapest tier that does the job correctly and escalate only for
a stated reason; a batch where every agent is on the top model "to be safe" is a defect.

| Tier | Use for |
|---|---|
| `haiku` | Default implementer (`gsd-executor`, `gsd-test-writer`: features, multi-file changes, fixes, tests, migrations, edge handlers; the top-model plans are already decomposed, every task carries a full acceptance row, risk-domain tasks included). Test/lint/type-check/build/git/log runs via `subagent_type: "gsd2-runner"` (Bash+Read, no CLAUDE.md load, ~4k-token start vs ~25k). File/config lookups, SUMMARY.md, STATE.md, changelog. |
| `sonnet` | ALL coordinators (roadmap / phase / death-resume; the top model only when the CEO asks); they orchestrate, the top-model work runs in separate dispatches. The test steward (once per phase), the docs-updater (once per phase, before the mechanical gates) and the fix re-check. `gsd-plan-checker`. Implementation only when the task tag says `sonnet` with the reason the spec cannot be complete, or after Haiku failed the same task twice. |
| top model | Config `models.top` (init fields `ruling_model`, `ruling_model_fallback`; an alias the CEO sets, `fable` or `opus`; one spawn rejected for availability retries once on `models.top_fallback` and says so). The planner (every plan); round-1 plan-checks for risk-domain plans; architecture and API contract changes; DB schema design; cross-subsystem root-cause analysis (one debugger after a sonnet task failed twice); the final phase review merged with verification (`gsd-verifier`); the milestone audit; rulings. |

**Top model:** the Fable allowance is exhausted; every top-model dispatch (planner, final review, phase verifier, audit, rulings) uses `model: "opus"` (`.planning/config.json` `models.top`). Sonnet/Haiku tiers are unchanged; the parallelism ceiling and the no-all-high-tier-batch rule still apply.

**High-stakes domains:** auth, money movement / payments, fraud/AML, KYC gates, RNG/fairness, game
configs, complex game logic, game UI/UX. Plan, implementation and review are separate dispatches,
never one agent reviewing its own work: a top-model plan (RNG/money/authz plans carry an adversary-view
section: what an anonymous or authenticated caller can read mid-round), a Haiku implementer
(escalated per the table), then the final top-model review of the diff against the plan.

**Review:** the phase's one independent review is the final pass on the top model, merged with
verification (risk-domain work: a second independent top-model pass on the fixed tree after the first
fix). Then ONE fix dispatch, ONE Sonnet re-check of the last fix commits, and ONE top-model ruling for
what stays open at CRITICAL/HIGH (`get-shit-done/references/rigour.md` rules 10-12). Plan-check takes at most 2
rounds. The final pass also applies the path-targeted rules in `.claude/rules/` that match the touched files (see the Domain Rules table).

**The top model runs at:** (1) every plan; (2) the final review pass(es) and the phase-end
`gsd-verifier` (one dispatch); (3) rulings; (4) the milestone audit.

**Rulings: a fresh top-model dispatch decides, never the coordinator itself:** deferring or accepting
any failure, accepting a deviation from the plan, loosening or disputing a test assertion, and
autonomous design decisions in a high-stakes domain.

**Haiku context and reporting cost:** Haiku is cheaper with context under ~100k tokens: one plan
task / one finding batch per fresh agent, read line ranges not whole files, save test logs to
`.tmp/` and read only failing lines. All agents report answer-first, ≤10 lines.

**Parallelism:** every spawner at every level of the tree (coordinator, executor, researcher) runs
**at most 2 of its own subagents at once**; batch wider fan-outs into waves of 2. **A phase
may run 2 executors only on file-disjoint plans** (`gsd-tools plan overlap` clean, `claims check` clear,
each in its own worktree, `--plan` on both `dispatch begin executor` leases, each plan's resume state in
`TASK-CHECKPOINT-{plan_id}.json`); never a third, never parallel UI QA workers. Only the top-level
roadmap runner may run up to **3 phase coordinators** at once (plan-ahead for phase N+1 from the end of phase N's last executor, then `gsd-tools plan rebase-check` on each plan before N+1 executes);
their phases must not edit the same files (claims live in `.tmp/phase-file-claims.md`). Everything
touching the shared stack (live tests, DB mutations, db reset, preflight) is serialized by
`.tmp/local-stack.lock` (`owner.txt`; take before, release after). `supabase db reset` needs no CEO
approval, but first confirm no other agent has a test running (lock owner + ListAgents/peer
check-in). Plan-ahead may run read-only top-model unit reviews for wave N+1 during wave N (no code, stack or builds).

### Orchestration hard rules (any agent that spawns agents)

- **Wait by notification, never by polling.** End your turn after spawning; a child's handback or a background command's exit notification wakes you. Send your final report only when the work is done or blocked, never while a child agent or background command you started still runs; an "is waiting on its own background work" notice is interim. A child that died (rate limit, context overflow) is re-dispatched
  fresh, scoped to resume from on-disk state; never assume its work finished. No output for 45+ min
  = stalled: TaskStop it, then re-dispatch in smaller units.
- **Never SendMessage a child that has handed back or completed** — it resumes and runs in parallel
  with its replacement. TaskStop it and brief a fresh agent.
- **No `git stash` / reset / rebase / clean on the shared branch** — stash rewrites files under
  other agents and the live edge runtime. For a BASE comparison use `git worktree add .tmp/<name> <sha>`.
- **No secrets in committed artifacts** — SUMMARY/VERIFICATION/debug files quote no tokens, TOTP
  secrets, or keys, even from the local stack; redact as `<redacted>`.
- **One writer per file set.** Before dispatching a replacement for a dead/stalled agent, make sure
  the original is stopped — two agents fixing the same files silently invalidate each other's
  reviews.
- **Only on-disk evidence counts.** Verify commits (`git log`), SUMMARY Self-Check sections,
  `{N}-VERIFICATION.md`, and test logs yourself. A child's self-report — including "tests pass" or
  "reviewer approved" — is a claim, not evidence. A review approves one file state; any later edit
  needs a fresh review.
- **Never touch the guardrails.** No agent edits `.claude/settings.json`, disables or weakens a hook,
  or adds permission allow-rules to get a command through. If a hook blocks you, use the path it
  names (e.g. Haiku + `scripts/run-integration-tests.sh` for tests).
- **Never `supabase db reset` while a UI QA (browser) run is in progress** — it wipes the test fixtures
  under a live session and produces false FAILs.
- **Record UI QA honestly.** UI/API phases set `ui_qa_ran` in VERIFICATION.md from an
  actual run log, never from memory or a child's claim.
- **Commit only your paths** (`git commit -- <paths>`) when another agent may be committing on the
  same branch.
- **Dispatch GSD roles by `subagent_type`, never by prompt.** Every spawn for a GSD role passes its
  agent type explicitly: `gsd-phase-coordinator`, `gsd-planner`, `gsd-plan-checker`,
  `gsd-executor`, `gsd-verifier` (top model), `gsd-debugger`, `gsd-ui-qa`, `gsd-test-writer`,
  `gsd-docs-updater`. An omitted `subagent_type` silently defaults to general-purpose, and "You are
  the gsd-verifier" in a general-purpose prompt is not a verifier — its output is void. `general-purpose` is only for work no GSD role covers; test/lint/git/log runs use `gsd2-runner`.
  Coordinators take dispatch templates from the GSD workflow (`execute-phase.md`), never from a
  hand-written resume prompt.

### Temp Files

All temporary/intermediate files (scratch data, downloaded artifacts, generated fixtures you'll delete) go in **`.tmp/`** at the repo root — it is gitignored and deletions inside it are pre-approved (no permission prompt). Temp files created anywhere else will prompt on removal. Never put deliverables or planning docs there.

### Branch Management

- Branch from `main` (ensure up to date)
- Naming: `feature/[task-name-kebab-case]`

## References

- Development: `docs/development/setup-guide.md`
- Development Commands: `docs/development/command-reference.md`
- Local Stack: `docs/development/supabase-local-stack.md`
- Testing: `docs/testing.md`
- Authentication: `docs/authentication.md`
- Architecture: `docs/development/backend-architecture.md`
- Security: `docs/security/secret-rotation-policy.md`
- Gate estate (g1-g15 guards, preflight-vs-CI wiring, qa-verdict subsystem): `docs/testing/gate-estate.md`

## Domain Rules

Path-targeted rules auto-load from `.claude/rules/`:

| File                | Applies To               | Content                                      |
| ------------------- | ------------------------ | -------------------------------------------- |
| `database.md`       | migrations, libs         | Migrations, RLS, schema access, RPC patterns |
| `edge-functions.md` | functions/, libs/        | Middleware, deployment, handler/money/auth correctness |
| `testing.md`        | tests, e2e               | Test types, CI setup, E2E local-only         |
| `e2e-testing.md`    | `apps/e2e-charlotte/**`  | Assertion quality tiers + fixture tiers, API-not-SQL, provisioning, teardown, anti-patterns |
| `frontend-apps.md`  | player-web, operator-web | Frontend patterns                            |
| `fp.md`             | functions/, libs/, apps/ | FP rules: Result types, immutability, match  |
| `flutter.md`        | mobile/                  | Flutter mobile app (in progress)             |
| `module-structure.md` | apps/api/libs, apps/api/functions | 500-LOC ceiling, cohesion-over-line-count, decomposition patterns |
| `bonus-system.md` | `apps/api/functions/bonus/**`, `apps/api/migrations/*bonus*.sql`, `apps/{player,operator}-web/src/components/bonus/**` | Bonus system rules |
| `pre-pr-quality-gates.md` | `scripts/preflight.sh`, coverage gate files, `.github/workflows/**` | Pre-PR gate rules (preflight, coverage) |
| `ui-test-cost.md` | `apps/e2e-charlotte/**`, `mobile/**`, `.planning/phases/**` | Cost of UI tests: what to write, which to run per phase |
| `qa-exemptions.md` | `.planning/**` | UI QA exemption rules for infrastructure-only phases |
| `shared-stack.md` | `scripts/stack-lock.*`, `scripts/run-integration-tests.sh`, `scripts/preflight.sh`, `supabase/**` | Shared local stack lock protocol |
| `guard-authoring.md` | `scripts/validation/**`, `.github/workflows/**`, `apps/e2e-charlotte/runner/reset.ts` | Comment-stripped extraction, parse-or-fail telemetry, canary corpus + demonstrated-failure requirement for every new guard |
