---
format: v2
phase: 73
passes: 1
---

# Phase 73 final review

| id | sev | state | owner | what | fix |
|----|-----|-------|-------|------|-----|
| 73-R01 | MEDIUM | closed | | get-shit-done/workflows/execute-roadmap.md completion: the ready build sat between part A (pre-PR gate, which writes the push marker) and B (`git push`). The base preset's push hook refuses a marker older than 1800 s (presets/base/hooks/lib/block-push-without-local-tests.pl:78); a 30-min build plus 10-min preview per stack spends that window, so an unattended MVP run would stop at the push. Now `**A0. MVP ready build**` runs before A's gate (execute-roadmap.md:335), so the gate also checks the tree holding the committed record; test pins the order, red with A0 moved back (captures/73-verify-a0-red.txt) | 0d40502a |
| 73-R02 | LOW | closed | | get-shit-done/bin/mvp-intake.js:203 owner steps were concatenated per stack, so a web + mobile choice on Supabase (nextjs-supabase-redis + flutter-supabase) listed "Database to production" twice in the one numbered block. Now de-duplicated in order; test "a shared owner step of two stacks is listed once" red on the old module (captures/73-verify-dedupe-red.txt) | eb02770c |
| 73-R03 | LOW | closed | | get-shit-done/workflows/new-milestone.md:397 reads `SELECTED_PRD_PATH`, which the MVP branch never sets; the MVP paragraph (:424) now names `.planning/prds/pending/<slug>.md` of each selected slug as the PRD content source | 7be25f1b |
