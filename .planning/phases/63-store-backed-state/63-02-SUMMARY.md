# 63-02 Summary: state commands on the store

## Outcome
- The eleven `state` commands (load, get, patch, update, advance-plan, record-metric, update-progress, add-decision, add-blocker, resolve-blocker, record-session) read and write the store, with main's arguments and JSON shapes.
- Each write runs inside one transaction with the STATE.md re-render (`withStateWrite`, gsd-tools.js). A refusal or a call that changes no row renders nothing.
- An unmigrated project refuses writes with exit 1 and the hint `run gsd-tools state migrate`. A non-git directory refuses with `NOT_A_GIT_REPO`. `state load` still answers from the file there.
- The markdown patching of these commands is deleted, with `stateSetField`, `stateWindow`, `stateExtractField`, `parsePlanProgressLine`, `replacePlanProgressLine` and `stateDiskPlanCounts`. `stateReplaceField` and `stateReplaceFieldTolerant` stay for `phase complete` (Phase 64).
- Packaging: `lib` is in package.json `files`. The installer copies `lib/store` into `get-shit-done/lib/store`, and install-record owns those files, so rollback removes them.
- Store trim: `lib/store/index.js` exports `openStore`, `tx`, `resolveStorePath`, `STATUS`, `assertStatus`. The phase, plan, milestone and kv helpers are gone.

## Commits
- `195de44c` feat(63-02): state commands read and write the store (gsd-tools.js, gsd-tools.test.js, tests/fix-round-3.test.js, tests/store/state-cli.test.js, package.json)
- `a0f9460a` refactor(63-02): keep only the store helpers commands use (lib/store/index.js, tests/store/store.test.js, tests/store/state-migrate.test.js)
- `06bf0855` fix(63-02): ship lib/store with the package and install it inside get-shit-done (bin/install.js, bin/install-record.js, bin/install.test.js)

Deviation: the plan's Task 1 and Task 2 commits are one commit. Both change the same `state` section of gsd-tools.js, and splitting it by hunk was not worth the risk.

## Net line change, get-shit-done/bin + lib/store vs main
`git diff --numstat main -- get-shit-done/bin lib/store`: **+813 / -967, net -154**.
- gsd-tools.js: +661 / -451 (net +210; includes the 63-01 migrate and render code)
- gsd-tools.test.js: +6 / -516 (net -510)
- lib/store/index.js: +79 (new on this branch)
- lib/store/schema.sql: +67 (new on this branch)

## Tests
- tests/store/state-cli.test.js: 21 cases in temp git repos, covering every acceptance row of 63-02 Task 1 and Task 2, the concurrent-writer case, the unmigrated and non-git refusals, and the installed-tree `state migrate` run.
- Deleted or rewritten markdown tests: gsd-tools.test.js (atomicWriteFileSync state-update cases, the concurrent state-update suite, Phase 51-01, Phase 57-02 record-session, pilot fix C2), tests/fix-round-3.test.js item 6 (eight tests; `both record-metric callers`, `update-plan-progress` and `phase complete` kept).
- tests/store/store.test.js and state-migrate.test.js now use SQL where they used removed helpers. The migrate idempotence check ignores `*_at` columns, because the second run's `datetime('now')` stamp could cross a second.
- Full `npm test`: **3425 pass, 0 fail** (log `.tmp/63-02-full2.log`, scratch).

## Deviations and open items
- `state get` on an unmigrated project refuses (exit 1, migrate hint). No workflow calls `state get` or `state load` apart from `state load`'s file fallback.
- `add-decision` accepts `--summary-file` and `--rationale-file`, and `add-blocker`/`resolve-blocker` accept `--text-file`. execute-plan.md:374-378 passes these flags.
- Owner rule vs plan: `STATUS` and `assertStatus` have no command caller. I kept them because the plan names them for the schema parity test. Remove them if the owner wants the strict rule.
- Store location: the plan asked for a `lib` entry and an installer copy. The installed `gsd-tools.js` resolves `../../lib/store` to `<config>/lib/store`, and better-sqlite3 resolves only from `get-shit-done/node_modules`. So the installer copies the store into `get-shit-done/lib/store`, and `gsd-tools.js` `loadStore()` prefers that copy when it exists.
- Not run: a real `node bin/install.js` run. It needs npm and network. The installed layout is covered by copying the tree with `copyWithPathReplacement` and running its `state migrate`.
- Still markdown until Phase 64: `phase remove`, `phase complete`, milestone complete (gsd-tools.js `atomicWriteFileSync(statePath` at 3 sites).

## Self-Check: PASSED
- Full `npm test` green on the committed tree (3425 pass, 0 fail).
- Commits `195de44c`, `a0f9460a` and `06bf0855` exist on this branch (`git log --oneline -4`).
- No schema change: `user_version` stays 2.
