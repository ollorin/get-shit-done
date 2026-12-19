# Requirements: v1.18.0 MVP Mode

**Defined:** 2026-12-19
**Source PRD:** `.planning/prds/pending/mvp-mode.md`
**Core Value:** Claude learns to make autonomous decisions based on the user's reasoning patterns, only stopping for actions that are irreversible, external, or cost money — dramatically reducing interaction overhead while preserving safety.

## v1 Requirements

MILE-57 through MILE-65 map 1:1 to the PRD's US-1 through US-9 (MILE-49..56 belong to v1.17.0). Acceptance criteria and API tests are the PRD's; the Phase column is the sole traceability owner.

- [ ] **MILE-57** (US-1): Project initialisation asks once whether the project is normal or MVP and writes `project.mode` (`standard` | `mvp`); missing or unknown reads `standard` with a notice; auto mode takes it from the idea document; every init output with `rigour` carries `project_mode`; top-level `mode` is unchanged.
- [ ] **MILE-58** (US-2): In MVP mode at most 5 questions (core function, target group, platforms, sign-in, money) produce the product brief with derived risk domains and 2-4 MVP PRDs through prd-v2; auto mode stops before any write when the core function or target group is missing.
- [ ] **MILE-59** (US-3): In MVP mode `new-milestone` composes every pending, complete and approved PRD into one milestone; auto mode does not stop on several PRDs; left-out PRDs are named in OG1; standard mode is unchanged.
- [ ] **MILE-60** (US-4): One stack-fit dispatch picks from the known stacks (Cloudflare; Next.js + Supabase + Redis; Flutter with Supabase) and writes the choice with reasons to the stack profile; when none fits it records an irreversible owner question and the stack-dependent steps wait.
- [ ] **MILE-61** (US-5): Every MVP gets the base preset, Flutter and Supabase packs when its stack has them, and one MVP overlay rule deployed only while `project.mode` is `mvp`; the overlay never relaxes a security rule; the igaming preset is never offered.
- [ ] **MILE-62** (US-6): An MVP phase runs the reduced pipeline (no discuss, at most one research agent, one plan-check round, no steward, no docs, no demo, no UX sweep, one final review), tests only critical flows beyond unit tests and lint, and has a 45/75-minute default budget; the never-skipped list stays.
- [ ] **MILE-63** (US-7): An MVP phase on auth, payments or personal data gets the D-c9573e policy (plan threat-model section, one real-stack integration test per risk flow, top-model review with a security brief); a plan leaving the scope rules is flagged and runs at standard rigour with full add-ons.
- [ ] **MILE-64** (US-8): The MVP milestone ends at a web preview URL and/or iOS and Android release artifacts in the milestone record with the numbered owner steps; a build or deploy failure is reported with its log path and the milestone is not delivered.
- [ ] **MILE-65** (US-9): Editing `project.mode` to `standard` takes effect at the next phase start, a running phase finishes in its mode, the next sync removes the overlay, completed MVP phases are not reopened and the first standard phase's plan lists flows with only MVP-level tests.

## Out of Scope

| Feature | Reason |
|---------|--------|
| Store publication, production deploys, automated TestFlight/Play uploads | Manual owner actions (D-a5ju4r); automated upload deferred to the PRD's Phase 2 |
| A new rigour level, a forked MVP workflow, a mode-switch command | Owner rule: one config value selects existing knobs (D-i1467g) |
| Next.js-specific pack, per-phase MVP metrics report | PRD Phase 2 list |
| Retrofitting tests onto completed MVP phases | PRD Non-Goals |
| Making the igaming preset deployable elsewhere | Packs instead (A-n1v25v) |

## Traceability

| Requirement | PRD Story | Phase | Status |
|-------------|-----------|-------|--------|
| MILE-57 | US-1 | Phase 70 | Pending |
| MILE-58 | US-2 | Phase 72 | Pending |
| MILE-59 | US-3 | Phase 73 | Pending |
| MILE-60 | US-4 | Phase 72 | Pending |
| MILE-61 | US-5 | Phase 71 | Pending |
| MILE-62 | US-6 | Phase 70 | Pending |
| MILE-63 | US-7 | Phase 70 | Pending |
| MILE-64 | US-8 | Phase 73 | Pending |
| MILE-65 | US-9 | Phase 71 | Pending |

**Coverage:** 9 requirements, 9 mapped, 0 unmapped; PRD stories covered 9/9.

---
*Requirements defined: 2026-12-19*
