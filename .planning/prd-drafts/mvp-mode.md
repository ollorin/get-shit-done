# Draft: MVP mode for GSD projects

Owner request, 2026-12-18 (translated from Russian, owner's words kept where they decide scope).

## Problem

Our two live projects (casino-mall: web on Cloudflare; igaming platform: web + mobile on Next.js, Flutter, Supabase, Redis) take a long time because they run the full GSD flow: many tests, many reviews. The owner has many product ideas and needs an option to build very fast MVPs and launch them in the stores or on the web.

## What the owner wants

1. Project initialisation (`/gsd:new-project`, and `/gsd:init-project` for an existing repo) asks once: normal mode or MVP mode. The mode is a value in the project config (`.planning/config.json`); switching an MVP to normal development later is just changing that value — no extra command (owner decision).
2. MVP mode:
   - The agent interviews the owner about the core functionality and the target group (short, focused).
   - From that description it generates several PRDs with the MVP's basic functionality, each run through the GSD PRD skill (prd-v2), then milestone and roadmap as usual.
   - Development is maximally accelerated:
     - unit tests and lint run as usual, but the number of tests is minimal;
     - integration tests cover only the most critical flows; the same for UI tests;
     - budget is maximally limited.
   - Review (owner choice): one final review per phase on sonnet; on auth, payments and personal-data paths one opus pass. No mutants, no second pass, no test steward.
   - No over-engineering (owner): hard-coding is allowed; local storage of data when the data is not critical, and so on.
   - Delivery (owner choice): up to a ready build — web deployed to preview/staging; mobile built with TestFlight / Internal-testing artifacts. Store publication and production deploy stay manual owner actions (external, irreversible).
3. Project creation runs a research step: can the MVP be built with technologies we already know? Owner choice: only our stacks (Cloudflare Workers/Pages for web; Next.js + Supabase + Redis; Flutter for mobile); if none fits, propose a new technology with reasons and ask the owner.
4. The matching Claude rules are deployed for the chosen stack (our presets), in their MVP-light form.

## Notes for the PRD

- GSD already has rigour levels (`standard`, `spike`, see `get-shit-done/references/rigour.md`), phase budgets (`workflow.budget.<level>`), owner gates, and presets (`get-shit-done/presets/base`, `igaming`, `packs`, `drivers`). Prefer one new project-level mode that selects existing knobs over a parallel flow.
- Owner rule for GSD itself: no over-engineering, simple and elegant; deleting beats wrapping.
