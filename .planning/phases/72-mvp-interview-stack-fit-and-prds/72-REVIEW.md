---
format: v2
phase: 72
passes: 1
---

# Phase 72 final review

| id | sev | state | owner | what | fix |
|----|-----|-------|-------|------|-----|
| 72-R01 | HIGH | closed | | get-shit-done/bin/mvp-intake.js:119 `MVP_LINE` read only the marker line; prd-v2 (templates/prd-v2.md MVP Boundary, and every PRD in .planning/prds) puts the ids on the next line, so `mvp prds` found 0 MVP stories and never reported an off-core story (criterion 3). Now `MVP_SECTION` reads to `**Phase 2`/`## `/`---`; test "template layout" red on old code (captures/72-verify-red.txt) | 92c7261a |
| 72-R02 | LOW | closed | | get-shit-done/bin/mvp-intake.js:184 `--needs a,,b` passed an empty need that no stack covers, giving a false owner question | 92c7261a |
