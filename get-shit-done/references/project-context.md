# Project Context

Shared reference for agents that read the project profile. Agents include the pointer block below and read every value through the profile reader, never from a default.

## Pointer block

Include this block verbatim in the agent prompt:

```
<project_context>
Domain facts and risk domains: `.planning/PRODUCT-BRIEF.md`. Commands, paths, services and tools: `.planning/STACK-PROFILE.md`.
Read the sections your role needs before acting. Every command, path and tool name comes from the profile.
If a key you need is missing, stop and report the key. Never substitute a default stack.
</project_context>
```

## Reading values

- `node get-shit-done/bin/gsd-tools.js profile get <key> --raw` prints one value. An absent key exits 1 with `profile key not set: <key>`.
- `node get-shit-done/bin/gsd-tools.js profile check` validates the whole profile and exits 1 on any missing or invalid key.
- Placeholders `{root}`, `{file}`, `{paths}` and `{project}` in command values are filled by the caller. `stack.commands.test_file` must contain `{file}` outside single quotes.
- A placeholder inside single quotes is shell text (an awk program, say) and is not read; `${name}` is shell expansion and is not read either. Write placeholders outside single quotes.

## Keys

| Key | Required | Meaning |
|-----|----------|---------|
| `project.slug` | yes | lowercase slug matching `^[a-z0-9][a-z0-9-]*$` |
| `project.owner_title` | yes | how rulings address the owner |
| `project.risk_domains` | yes | unique risk domain ids |
| `project.ruling_topics` | yes | unique ruling topic ids |
| `stack.commands.test_file` | yes | command for one test file; takes `{file}`, a path relative to the project root, and runs from the root (a command that `cd`s into a subdirectory must still resolve that root-relative path). `none` or `null` acknowledges a project with no code yet (also for `test_all`, `typecheck`, `lint`): warning `not configured yet`, not a failure |
| `stack.commands.<name>` | no | `test_all`, `typecheck`, `lint`, `format`, `frontend_test`, `build`, `pre_pr_gate`, `search`; for the test steward: `test_timing` (prints per-file seconds as JSON `[{"file","seconds"}]` read from the runner's existing logs; the steward's only timing source, unset means no file is timed and no file is run to time it) and `residue_check` (prints one integer, rows or files tests left behind, 0 is clean; when set, each in-diff test file runs once through `test_file`) and `unused_code` (a command that fails on unused code or dependencies; when set, `project init` and `project sync` append the `unused-code` gate, unset means no gate) |
| `stack.preset`, `stack.preset_version` | no | preset name and version, non-empty strings |
| `stack.paths` | no | `backend`, `migrations`, `api_globs`, `e2e_scenarios`, `frontends` |
| `stack.test_command_shapes` | no | array of allowed test command shapes; `<file>` is a literal token shown to agents, never substituted |
| `stack.gates` | no | array of `{id, run}`; ids unique |
| `stack.services` | no | array of `{name, url, health?, health_cmd?, launch?, ready?}`; names unique. `health` is a URL or path (probed with curl, a path is appended to `url`); `health_cmd` is a shell command that prints the HTTP status, the only health field that is evaluated |
| `stack.capabilities` | no | `backend`, `web_ui`, `native_ui` (iOS, Android, desktop or cross-platform app): `{}` on, `false` or absent off, except that `project init` fills an absent `backend` and `web_ui` with `{}`; `native_ui: {device_classes?}` deploys `ui-test-cost.md` without the web rules; `ui_qa: {driver, agent, tool_prefix?, reset_patterns?, viewports?}` |
| `stack.ui_tests` | no | `require_why` (`true`: `scripts/run-selected-specs.mjs` refuses a `scope:` spec with no `why:` line; absent: a warning; `project init` writes `true` for a new project with a UI), `slow_test_seconds` (default 30 for a browser runner's `list` report, 60 for `--machine` event lines of a native test command) |
| `stack.isolation` | no | `port_base` (1024-65535), `container_suffix`, `lock_dir`, `machine_locks` |

Shared-stack opt-in: with `stack.isolation.lock_dir` set, `init execute-phase` only prints a notice when `.claude/rules/shared-stack.md` is absent; `workflow.stack_lock.enforce: true` in config turns that into an error and makes `gsd-tools stack require-lock` (called by a project's reset and test scripts) fail unless `STACK_LOCK_HELD=1`.

An unknown key under these scopes is a warning, not an error.

## Example

<!-- profile-example -->
```json
{
  "project": {
    "slug": "demo-app",
    "owner_title": "owner",
    "risk_domains": ["auth", "billing"],
    "ruling_topics": ["auth", "security"]
  },
  "stack": {
    "paths": { "backend": "src", "api_globs": ["src/api/**"] },
    "commands": {
      "test_file": "npm test -- {file}",
      "test_all": "npm test",
      "typecheck": "npx tsc --noEmit",
      "lint": "npx eslint {paths}"
    },
    "gates": [{ "id": "unit", "run": "npm test" }],
    "services": [{ "name": "web", "url": "http://127.0.0.1:4100", "health": "http://127.0.0.1:4100/health" }],
    "capabilities": {},
    "isolation": { "port_base": 4100, "lock_dir": ".tmp", "machine_locks": [] }
  }
}
```
