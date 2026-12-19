# MVP overlay

`project.mode` is `mvp` in `.planning/config.json`, so this rule applies to every task while it stays `mvp`.

## What MVP allows

- The simplest working solution first.
- Hard-coding and local storage are allowed for non-critical data.
- Switching to `standard` is an edit of `project.mode`; it takes effect at the next phase start of an execute-roadmap run; a phase run directly reads it live.

## Scope rules

- Authentication only through a managed provider; no custom password storage.
- Checkout only through a hosted page; a charge counts only after a signed, idempotent webhook confirms it.
- Personal data is never kept in local storage or in code.
- No secret in a client bundle.
- Previews use test-mode keys with fake users, or sit behind access control.
- A plan that cannot keep these rules sets `scope_exit: true` in its frontmatter and runs `standard`.

## Tests

- Acceptance rows only on critical flows, plus one real-stack integration test per risk flow.
- Unit tests, lint and the type check as usual.

This overlay wins over another rule only where it says so, and never over a security rule: `handler-correctness.md`, the security parts of `data-integrity.md`, and any security skill of the project.
