---
phase: 73-multi-prd-milestone-and-ready-build
verified: 2026-12-19T18:00:00Z
ui_qa_ran: false  # no rendered files: workflow prose, a CLI module and a JSON catalogue
open_critical_high: 0
---

# Phase 73: Multi-PRD milestone and ready build Verification Report

**Phase Goal:** After the owner's composition and roadmap approvals, an MVP is built from all its PRDs in one unattended run that ends at a web preview URL and mobile release artifacts with the remaining owner steps listed.
**Status:** passed (after three in-review fixes: eb02770c, 0d40502a, 7be25f1b)
**Re-verification:** No

## Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | MVP new-milestone composes every pending, complete, approved PRD; auto no longer stops on several; OG1 lists slugs and left-out PRDs with reason; standard unchanged | VERIFIED | bin/mvp-intake.js:149 `composePrds` (stage marker checked first, then approval; `assumed` approvals from unattended prd.md:545 count, same as the standard K2 "carries an approval line"); CLI `mvp compose` exit 0/1/2 (:300). new-milestone.md:24, :72 (replaces K2, prompt and approval step in MVP only), :383 (OG1 `PRDs: <slugs>; left out: ...`), :424 (roadmapper gets every PRD), :553 (move per slug, one commit). Init field gsd-tools.js:11339, :11955. Standard K2 sentence and "Never pick among several PRDs by guessing" unchanged (:74); every MVP paragraph opens with the MVP marker (test "every paragraph naming the MVP mechanics"). Manual run: a complete+assumed, a complete-unapproved, a pm PRD -> selected [a], left_out b unapproved, c incomplete, rc 0 |
| 2 | Milestone ends with preview URL (web) / artifact paths (mobile) in the milestone record plus one numbered owner-step block with the named items | VERIFIED | presets/mvp-catalogue.json:97, :121, :148 `delivery` per stack; bin/mvp-intake.js:192 `deliveryRecord` (lines per entry, owner steps numbered 1..n, de-duplicated since eb02770c); execute-roadmap.md:335 A0 writes `.planning/milestones/{v}-DELIVERY.md` and commits it; complete-milestone.md:305 appends it to MILESTONES.md. Flutter owner steps carry uploads, listings, review submission, 12 testers/14 days, Data safety, account deletion; web stacks carry the production deploy |
| 3 | Build or preview failure reported with log path; milestone not reported delivered | VERIFIED | `delivered` = every entry proven (`every`, mutant M2 killed); `failed` needs a log (`NEEDS_FIELDS`); an `ok` without an https URL or artifacts is undelivered; missing credentials -> `no_credentials`, first owner step names the variable (owner decision: undelivered + owner step). CLI exit 1 still writes the record; execute-roadmap.md:335 carries NOT DELIVERED with the log into every summary; complete-milestone.md:305 never calls it delivered |
| 4 | Tests: 1/3/0 eligible; one incomplete among three; standard three-PRD unchanged; record URL/artifacts per platform; failed build undelivered | VERIFIED | mvp-intake.test.js describes "MVP PRD composition", "MVP delivery record", "gsd-tools mvp compose and record CLI", two shipped-text describes; project-mode.test.js "73-01 init ... carry project_mode"; tests/new-milestone-auto.test.js unchanged and green |

## Standard mode unchanged

`git diff f1eb255a..HEAD -- get-shit-done/workflows`: every addition is a paragraph opening with an MVP gate (`MVP mode (...)`, `**A0. MVP ready build** (... mvp only; standard skips it)`, `MVP mode:` in complete-milestone), plus `project_mode` in the execute-roadmap parse list. gsd-tools.js gains one additive init field in two inits.

## Tests (run by the verifier, not the full suite)

- `node --test` on mvp-intake, project-mode, new-milestone-auto, execute-roadmap-wiring, top-model, roadmap-truth, agnostic-lint, reference-sweep: 214/214 on b3b58df8, 215/215 after the fixes; `node scripts/agnostic-lint.js check` ok (39 denied, 392 allowed).
- Fix evidence: captures/73-verify-dedupe-red.txt (old module: expected 1, actual 2) and -green.txt (71/71); captures/73-verify-a0-red.txt (A0 moved back after A: assertion "before the gate" fails) and -green.txt (138/138, lint exit 0).
- Mutant logs present for every claimed kill: captures/73-01-mutants.txt (M1 approval dropped, M2 every->some, M3 init literal, agnostic flutter line, A2-moved-after-C), task1/task2-mutants.txt. They hold one result line each, not full runner output (form note, not a gap).
- No `captures/gates.txt` for this phase (light process per the handoff brief); the affected tests above stand in for it.

## Review (final pass, code-style checklist, over-engineering)

Findings in 73-REVIEW.md: 73-R01 MEDIUM, 73-R02 LOW, 73-R03 LOW, all closed in-review. Code style: pure `composePrds`/`deliveryRecord`, results not throws (file write wrapped, `writeRecord`), dispatch by tables (`NEEDS_FIELDS`, `LINES`, `FIXES`, `COMMANDS`), status and stack allow-lists with own-property check (`__proto__`/`toString` refused, exit 2, checked by hand), inputs unchanged (test), module 342 lines. Over-engineering: no new command, agent or script; delivery data in the catalogue. Nothing to cut.

Unverified by design (plan "Not built"): the catalogue build and preview commands were never executed (no toolchain or credentials here). Probe to settle: one MVP run with `CLOUDFLARE_API_TOKEN` / `VERCEL_TOKEN` set and a Flutter toolchain on macOS. Known shape risks for that run: `flutter build ipa` needs Apple signing and fails the whole `&&` build without it (record says NOT DELIVERED, correct but Android artifacts then go unreported); wrangler may also need `CLOUDFLARE_ACCOUNT_ID` for multi-account tokens.

Form note: 73-01-SUMMARY.md still names the ready build "A2 ... between A and B"; since 0d40502a it is A0, before A.

## Anti-Patterns Found

None open.

---
_Verified: 2026-12-19_
_Verifier: Claude (gsd-verifier)_
