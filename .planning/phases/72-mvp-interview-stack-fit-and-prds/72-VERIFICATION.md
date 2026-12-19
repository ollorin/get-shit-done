---
phase: 72-mvp-interview-stack-fit-and-prds
verified: 2026-12-19T12:00:00Z
ui_qa_ran: false  # no rendered files: workflow prose, a CLI module and a JSON catalogue
open_critical_high: 0
---

# Phase 72: MVP interview, stack fit and PRDs Verification Report

**Phase Goal:** In MVP mode, project creation turns at most five answers into a product brief, a known-stack choice and 2-4 MVP PRDs without the owner writing a PRD.
**Status:** passed (after one in-review fix, 92c7261a)
**Re-verification:** No

## Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | At most 5 questions; risk domains only from sign-in/money/data; auto stop before any write naming the missing input | VERIFIED | presets/mvp-catalogue.json (5 questions, risk_domains auth/payments/personal_data); bin/mvp-intake.js:34-56 `deriveBrief`; workflows/new-project.md:57 (auto check, exit 1 prints missing ids, placed before `git init` at :61), :198 (section 3 MVP path), :344 (brief risk domains, no other) |
| 2 | One stack-fit dispatch picks Cloudflare / Next.js+Supabase+Redis / Flutter+Supabase or a combination, one reason line to the profile; none fits -> irreversible A- question, dependent steps wait, auto stops; summary before PRDs | VERIFIED | bin/mvp-intake.js:94-117 `fitStack` (per platform, so web+mobile is a combination), :82-92 owner question `reversibility: irreversible`; new-project.md:524-526; templates/stack-profile.md:69 `## Stack Choice`; new-project.md:574 summary step |
| 3 | 2-4 PRDs via prd-v2 `--coordinated`, one commit; MVP holds only core stories; off-core story reported | VERIFIED after fix | new-project.md:570-579 (5.7), workflows/prd-v2.md step 6 `[core]` mark; bin/mvp-intake.js:119-139. Before 92c7261a the check read only the marker line, while prd-v2 writes ids on the next line, so it never reported an off-core story on real output (72-R01). Now `gsd-tools mvp prds` on .planning/prds PRDs reports every unmarked story |
| 4 | Tests: brief per sign-in/money/data combo; PRD count 2-4; off-core reported; web-only, mobile-with-payments, unsupported -> owner question, no deploy | VERIFIED | bin/mvp-intake.test.js describes "risk domains per answer combination" (8 combos), "PRD count and MVP boundary", "stack fit", "gsd-tools mvp CLI" (owner question recorded via decisions.js, deploy false) |

## Standard mode unchanged

Every workflow edit is an MVP-gated paragraph or a new 5.7 section (`git diff 052521af^..HEAD -- get-shit-done/workflows`); the only edit to shared text is the parenthetical "(MVP: 5.7, then 9)" in the auto-mode list. gsd-tools.js gains one `case 'mvp'` (:14600) and touches no existing case.

## Tests (run once, not the full suite)

- `node --test get-shit-done/bin/mvp-intake.test.js scripts/agnostic-lint.test.js`: 74/74 pass (captures/72-verify-tests.txt).
- After the fix: mvp-intake.test.js 45/45 (captures/72-verify-fix.txt); new test red on the old module (captures/72-verify-red.txt); agnostic-lint 30/30.
- No `captures/gates.txt` was produced for this phase (light process per the handoff brief); the affected tests above stand in for it.

## Review (final pass, code-style checklist, over-engineering)

Findings in 72-REVIEW.md: 72-R01 HIGH closed, 72-R02 LOW closed (both 92c7261a). Code style: results not throws (file reads wrapped, :158-164, :206-212), no input mutation (test "inputs are never changed"), dispatch by table (`COMMANDS`, `TYPE_CHECK`), pure core with I/O only in `runCli`, module 222 lines. Over-engineering: no new slash command; one gsd-tools subcommand, data in one catalogue file, reuse of prd-v2, decisions.js and gsd-project-researcher. Nothing to cut.

## Anti-Patterns Found

None open.

---
_Verified: 2026-12-19_
_Verifier: Claude (gsd-verifier)_
