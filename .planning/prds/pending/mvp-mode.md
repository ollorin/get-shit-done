<!-- stage: complete -->
<!-- approval: assumed 2026-12-18 -->

# PRD: mvp-mode

**Created:** 2026-12-18
**Status:** pending
**Concept:** A project-level MVP mode for GSD: project initialisation asks once whether the project is normal or MVP; in MVP mode a short interview (core function, target group) produces a few MVP PRDs through prd-v2, the stack is chosen only from our known stacks with our rules deployed, and phases run on a reduced pipeline (minimal unit tests, integration and UI tests only for critical flows, one review plus a security pass, a tight budget) up to a ready build. One config value selects existing knobs; switching to normal development is editing that value.
**Inputs:** draft `.planning/prd-drafts/mvp-mode.md` (owner-approved 2026-12-18) | brief: .planning/PRODUCT-BRIEF.md, .planning/PROJECT.md | siblings indexed: 2

**Design rule from the owner:** no over-engineering, simple and elegant. In MVP products hard-coding and local storage of non-critical data are allowed (D-d35hge).

---

## Problem Statement

**Target user:** the owner, who runs two long-lived products through the full GSD flow (casino-mall: web on Cloudflare; the igaming platform: web and mobile on Next.js, Flutter, Supabase, Redis) and has many further product ideas to test.

**Problem:** every GSD project runs one pipeline sized for production products. At `standard` rigour a phase gets a discuss step, up to two plan-check rounds, a test steward, a full final review, and on risk-domain paths a threat model, real-database tests with one mutant per behaviour and two sequential top-model review passes (`get-shit-done/references/rigour.md` "What runs", line 18 onward); the budget is 90 min per phase, 150 min with risk add-ons (`get-shit-done/bin/phase-budget.js:9`). The only lighter level, `spike`, is throwaway feasibility work that may not write product code (rigour.md, "What runs", Purpose row). There is no setting between the two, so an idea costs as much process as a production product and is not tested on users quickly.

Further gaps found in the code:
- `new-milestone` takes one PRD as the milestone foundation, and in auto mode it stops when more than one PRD is pending (`get-shit-done/workflows/new-milestone.md:70`). An MVP made of several PRDs cannot be built in one unattended run.
- The igaming preset is a pinned snapshot of the igaming repository and must not be deployed into another repository (`get-shit-done/presets/igaming/README.md:49`). For a new Next.js + Supabase + Flutter product, the only deployable rules today are the base preset.
- The top-level config key `mode` already means `interactive | yolo` (`get-shit-done/templates/config.json:2`, `get-shit-done/references/auto-mode.md:9`), so "mode: mvp" would collide with auto mode.

**Current solutions:** run the full flow anyway (slow), or build outside GSD (no plans, no records, no rules).

**Gap:** one switch that makes GSD build a small product fast, on a stack we already know, with our rules, while auth, payments and personal data stay safe, and that can be turned off when the MVP takes off.

---

## Goals

1. An MVP project goes from idea to a ready build (web preview URL, mobile build artifacts) in one unattended run after the owner's two existing approvals (composition, roadmap).
2. An MVP phase costs a fraction of a standard phase: fewer dispatches, fewer tests, one review.
3. Auth, payments and personal data of an MVP are protected by a small fixed policy, not by the full risk add-ons (D-c9573e).
4. The MVP uses only stacks we know and gets our rules for that stack (D-v3pmc7).
5. Moving an MVP to normal development is one config edit (D-i1467g).

---

## Non-Goals

- Store publication and production deploys: manual owner actions (D-a5ju4r).
- A new rigour level, a parallel MVP workflow or an MVP copy of any workflow: MVP mode selects existing knobs.
- Retrofitting tests or reviews onto phases already completed in MVP mode when the project switches to standard.
- Making the igaming preset deployable in other repositories; stack rules come from packs (A-n1v25v).
- New technologies chosen without the owner: outside our stacks the agent only proposes (D-v3pmc7).
- Analytics or user-feedback collection inside the MVP product: per product PRD, not part of GSD.

---

## Success Metrics

| Metric | Target or direction | Measured from |
|---|---|---|
| Wall minutes per MVP phase | at most half of a standard phase on the same project size | `phase_complete` event `wall_minutes_spent` (rigour.md rule 7) |
| Dispatches per MVP phase | down against standard (no discuss, no steward, one review) | `phase_complete` event `dispatches_spent` |
| Idea to ready build | one unattended run after OG1 and OG2 | milestone events between `owner-gate approve --kind roadmap` and the build record |
| Risk-flow coverage | every risk flow of the MVP has its one real-stack test and the security pass | phase VERIFICATION record, risk-flow rows |

---

## Relationship to Adjacent PRDs

| PRD | Direction | What crosses the boundary |
|---|---|---|
| `prds/done/sqlite-project-state.md` | needs | the mode is project config, not store state; phase events (`phase_complete` with budget fields) come from the store |
| `prds/done/multi-user-project-state.md` | shares | nothing new crosses; the mode value travels with the committed config like every other key |

---

## User Stories

- **US-1** As the owner, I want project initialisation to ask once whether the project is normal or MVP, so that the whole pipeline follows one recorded choice.
- **US-2** As the owner, I want a short interview about the core function and the target group that produces a few MVP PRDs, so that I go from idea to an approved scope without writing PRDs myself.
- **US-3** As the owner, I want one milestone built from all of the MVP's PRDs, so that the MVP is built in one unattended run.
- **US-4** As the owner, I want the stack chosen only from our known stacks, with a proposal and a question when none fits, so that we build on what we can support.
- **US-5** As the owner, I want our rules deployed for the chosen stack with an MVP overlay, so that agents follow our conventions but are allowed the MVP shortcuts.
- **US-6** As the owner, I want MVP phases to run a reduced pipeline (minimal tests, one review, tight budget), so that each phase is fast and cheap.
- **US-7** As the owner, I want auth, payments and personal-data flows to keep a small fixed safety policy, so that speed never costs an account takeover, a free paid feature or a data leak.
- **US-8** As the owner, I want the run to end at a ready build (web preview, mobile artifacts) with the remaining store steps listed, so that I only do the irreversible steps myself.
- **US-9** As the owner, I want to switch a successful MVP to normal development by editing the config value, so that the next phase runs the full flow with no migration.

---

## Acceptance Criteria

### US-1 Mode choice at initialisation
- [ ] `new-project` and `init-project` ask one question: normal or MVP. The answer is written to the config as `project.mode` = `standard` | `mvp` (A-w5elep). The top-level key `mode` (`interactive` | `yolo`) is unchanged.
- [ ] Missing or unknown value reads as `standard`, with a notice naming the bad value; never as `mvp`.
- [ ] Auto mode takes the mode from the idea document; when the document does not say, `standard`.
- [ ] Every `init` output that already carries `rigour` also carries `project_mode`, and the first line plan-phase and execute-phase print names it.
- **API tests:** config with `mvp`, `standard`, absent, misspelled value; init output field for each; top-level `mode: yolo` with `project.mode: mvp` both honoured independently.

### US-2 MVP interview and PRDs
- [ ] In MVP mode, new-project's deep questioning is replaced by at most 5 questions: the core function (the one job the product does), the target group, the platforms (web, mobile, both), whether users sign in, whether money moves.
- [ ] The answers become the product brief; risk domains are derived from them: auth when users sign in, payments when money moves, personal data when user data is stored. No other risk domains unless the owner names them.
- [ ] From the brief, 2 to 4 PRDs are generated, each run through prd-v2 (`--coordinated`, one commit at the end); each PRD's MVP Boundary holds only the stories needed for the core function; everything else goes to the PRD's Phase 2 list. Rule of thumb from the research: write the scope, then cut it (Research Findings).
- [ ] Auto mode: answers come from the idea document; a missing core function or target group stops before any write and names the missing input (auto-mode K3).
- **API tests:** brief written with derived risk domains for each yes/no combination; PRD count between 2 and 4; a PRD with an MVP story outside the core function is reported by the generator, not silently kept.

### US-3 One milestone from several PRDs
- [ ] In MVP mode, `new-milestone` selects every pending, complete and approved PRD of the MVP as one milestone composition; the roadmapper receives all of them. Standard mode keeps today's single-PRD selection.
- [ ] Auto mode no longer stops on several pending PRDs when the project is in MVP mode; OG1 (composition) lists them by slug.
- [ ] A PRD that is not complete or not approved is left out and named in the OG1 summary.
- **API tests:** 1, 3 and 0 eligible PRDs in MVP mode; one incomplete PRD among three; standard mode with three PRDs unchanged (still stops in auto mode).

### US-4 Stack fit
- [ ] Project creation in MVP mode runs one stack-fit research step over the brief: it picks one of the known stacks — web on Cloudflare Workers/Pages; web on Next.js + Supabase + Redis; mobile on Flutter (with Supabase as its backend) — or a combination of them, and writes the choice with one line of reasons to the stack profile.
- [ ] When no known stack fits (for example a native-only device feature), the step proposes one new technology with its reasons and records it as an owner question (`A-`, irreversible); the stack-dependent steps wait for the answer; in auto mode the run stops there (D-v3pmc7).
- [ ] The research is one agent dispatch; it reads the stack catalogue, not the web, unless a feature needs a platform capability check.
- **API tests:** brief for a web-only product, a mobile product with payments, and a product needing an unsupported capability; the last produces the owner question and no deploy.

### US-5 Rules for the stack, MVP overlay
- [ ] Every MVP project gets the base preset with its capability-gated rules (backend, web UI), as today (`get-shit-done/bin/project-deploy-render.js:255`).
- [ ] A stack with Flutter gets a Flutter pack; a stack with Supabase gets a Supabase pack. Both packs hold only the generic parts of the igaming rules (no product names, no bonus or wallet rules) and install through the existing pack mechanism (A-n1v25v). Cloudflare uses the base preset alone.
- [ ] One MVP overlay rule is deployed when `project.mode` is `mvp` and removed by the next sync when it is not. It states: hard-coding and local storage allowed for non-critical data (D-d35hge); the risk-flow scope rules of D-c9573e; minimal tests; the overlay wins over a base rule only where it says so, never on the security rules.
- [ ] The project's CLAUDE.md block names the mode in one line.
- **API tests:** deploy for each known stack lists the expected files; sync after a switch to `standard` removes the overlay and nothing else; the igaming preset is never offered for an MVP.

### US-6 Reduced phase pipeline
- [ ] In MVP mode a phase runs: no discuss step; at most one research agent; the planner as today; one plan-check round; executors as today; no test steward; no docs update; no demo script; no UX sweep; one final review pass (D-h50ay3).
- [ ] Tests: unit tests and lint run as usual; a plan adds tests only for its acceptance rows on critical flows; integration and UI tests cover only critical flows. A critical flow is the core-function journey of each PRD plus every risk flow.
- [ ] The phase-end gate runs as today on the phase's own tests; the milestone-end full gate runs once, as today.
- [ ] Budget: MVP defaults are 45 wall minutes per phase and 75 with risk add-ons, overridable by the existing `workflow.budget` keys; breach behaviour is unchanged (rigour.md rule 7).
- [ ] Everything rigour.md lists as never skipped stays: the final review, `phase complete` refusing without a passed VERIFICATION, no secret in a committed file.
- **API tests:** init output for an MVP phase shows the reduced step list and budget; `phase complete` still refuses without VERIFICATION in MVP mode; a standard-mode project is byte-for-byte unaffected in its init output except the new `project_mode` field.

### US-7 Risk-flow safety policy (D-c9573e)
- [ ] A phase touching auth, payments or personal data gets: a short threat-model section in its plan (abuse case and control per risk flow); one real-stack integration test per risk flow covering the happy path, no token, another user's resource through the client path (not the service role), and for payments a webhook with a bad signature and a replayed event; the final review on the top model with a security brief (server-side authorisation read from the code). No mutants, no second pass.
- [ ] Scope rules: auth only through the stack's managed provider; payments only through a hosted checkout, confirmed by a signature-verified, idempotent webhook; personal data never in local or device storage and never hard-coded; secrets never in a client bundle; previews use test-mode keys and fake users, or sit behind access control.
- [ ] A phase that leaves a scope rule (custom auth, direct card handling) runs at standard rigour with full risk add-ons; the plan-checker flags it.
- **API tests:** a plan with a risk flow but no threat-model section fails plan-check; a risk flow without its integration test is a final-review finding; a plan introducing custom password hashing is flagged and switched to standard.

### US-8 Ready build
- [ ] Web: the milestone ends with a preview deploy (Cloudflare Pages/Workers preview or the Next.js host's preview) and its URL in the milestone record.
- [ ] Mobile: the milestone ends with release build artifacts for iOS (for TestFlight) and Android (for the Play internal testing track) and their paths in the record; uploading them, store listings, review submission and production deploy are listed as owner steps with the exact commands (D-a5ju4r).
- [ ] The owner-step list includes the store points the research found: Play closed test with 12 testers for 14 consecutive days for new personal accounts before production; the Play Data safety form for closed, open and production tracks; Apple in-app account deletion when the app creates accounts (Research Findings).
- [ ] A build or preview deploy failure is reported with its log path; the milestone is not reported as delivered.
- **API tests:** the milestone record holds a URL or artifact paths for each platform of the stack; a failed build leaves the record undelivered.

### US-9 Switch to normal development
- [ ] Editing `project.mode` to `standard` takes effect at the next phase start; a running phase finishes in the mode it started in.
- [ ] The next sync removes the MVP overlay rule.
- [ ] Completed MVP phases are not reopened; the first standard phase's plan lists the critical flows that have only MVP-level tests, as input to its own scope.
- **API tests:** switch between two phases; switch during a running phase; sync after switch.

---

## UX Notes

Command-line and agent output only; no screens.
- Initialisation: one question with two options (Normal, MVP) and a one-line description of each.
- MVP interview: up to 5 short questions, each answerable in one line; the summary shows the derived risk domains and the stack choice before the PRDs are written.
- Phase header line: `Phase {N}: mode mvp, rigour standard, risk domains: {names | none}, budget {wall} min`.
- Milestone end: one block with the preview URL or artifact paths and the numbered owner steps.

---

## MVP Boundary

**MVP (Phase 1):**
US-1, US-2, US-3, US-4, US-5, US-6, US-7, US-8, US-9

**Phase 2 (deferred):**
- Automated upload to TestFlight internal testing and the Play internal track when credentials are configured.
- A Next.js-specific pack (the base preset's web-UI rules cover it for now).
- Per-phase MVP metrics report comparing against standard phases.

---

## Non-Functional Requirements and Compliance

- Baseline applies (`.planning/prds/BASELINE.md`): CLI only, no server; unattended runs never block except at owner gates and irreversible questions.
- **Backward compatibility:** a project without `project.mode` behaves exactly as today. Standard mode output changes only by the new `project_mode` field.
- **Security of generated products:** D-c9573e is the floor; the MVP overlay never relaxes a security rule of the base preset (handler and data-integrity rules stay in force on risk flows).
- **Simplicity:** one config value; no new rigour level, no forked workflow files; the mode selects existing steps and budgets. Code and prose deleted or reused counts as progress.
- **Compliance (generated products):** store-policy points are owner steps (US-8); payment card data stays with the hosted checkout provider.
- **Settings:** `project.mode` (owner, edited in config; read at each phase start); `workflow.budget.<class>.wall_minutes` (existing, owner); the known-stack catalogue (GSD maintainers, in the GSD repository, changed by a release); the MVP overlay text (GSD maintainers). Fixed in code: the risk-flow policy of D-c9573e and the never-skipped list of rigour.md.

---

## Tech Candidates

Uses the product baseline; no additions.
- Mode resolution: next to `resolveRigour` in `get-shit-done/bin/rigour.js` and the budget defaults in `get-shit-done/bin/phase-budget.js`; the init outputs carry the field. Alternative: a separate module (rejected: one value, one place).
- Overlay rule and stack packs: the existing preset file list with its capability filter and the existing pack install. Alternative: a second preset per stack (rejected: duplicates the base).
- Constraint: workflows branch on `project_mode` from init, never re-read the config themselves.

---

## Research Findings

- Ries: the MVP is the version that yields the most validated learning for the least effort; teams over-focus on "minimum" and forget "viable". https://leanstartup.co/what-is-an-mvp/
- Heuristic attributed to Ries: write down the MVP, then cut it in half. https://stvp.stanford.edu/wp-content/uploads/sites/3/2024/09/building-the-minimum-viable-product-transcript.pdf
- OWASP ASVS Level 1 is the baseline for low-assurance applications and is largely verifiable by automated tests. https://owasp.org/www-project-asvs/ (exact wording unverified: partial fetch)
- Stripe Checkout and Elements keep card fields on Stripe's domain, so card data never reaches the app's servers (SAQ A per Stripe support; another Stripe page says SAQ A-EP: confirm with the acquirer). https://support.stripe.com/questions/what-is-pci-compliance , https://stripe.com/resources/more/which-pci-saq-does-your-business-need
- Google Play: personal developer accounts created after 2023-11-13 need a closed test with at least 12 testers opted in for 14 consecutive days before production access. https://support.google.com/googleplay/android-developer/answer/14151465?hl=en
- Google Play Data safety form is required for apps on closed, open or production tracks; internal-testing-only apps are exempt. https://support.google.com/googleplay/android-developer/answer/10787469?hl=en
- TestFlight: up to 100 internal testers (no review), up to 10,000 external testers; the first external build goes to App Review; builds are testable for 90 days. https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview
- Apple 5.1.1(v): an app that supports account creation must offer in-app account deletion; deactivation alone fails review. https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion
- Cloudflare Pages preview deployments are public by default; an Access policy restricts previews only. https://developers.cloudflare.com/pages/configuration/preview-deployments/
- Vercel: new projects default to Standard Protection covering preview deployments. https://vercel.com/docs/deployment-protection
- Unverified (not sourced): critical-path test-pyramid guidance; Apple 4.2 and 2.1 wording; Play internal track tester limit; Cloudflare Workers preview URLs.

---

## Open Questions

None critical. All owner choices are recorded as decisions (D-i1467g, D-v3pmc7, D-h50ay3, D-a5ju4r, D-d35hge); the risk-flow policy is ruling D-c9573e.

---

## Assumptions

- **A-w5elep** — config key `project.mode` (`standard` default | `mvp`); top-level `mode` is not reused. Reversibility: costly.
- **A-n1v25v** — rules per MVP: base preset + MVP overlay rule + Flutter and Supabase packs extracted from the generic igaming rules; Cloudflare uses base alone; the igaming preset is never deployed elsewhere. Reversibility: costly.

---

*PRD Status: pending*
*Stored: .planning/prds/pending/mvp-mode.md*
*Ready for: /gsd:new-milestone*
