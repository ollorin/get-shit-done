# Cost of UI Tests

UI tests take the most time of all tests, so they are chosen and written by cost. Applies to every test that drives a user interface, web or native (iOS, Android, desktop, cross-platform), and to every UI selection record. Gated: deployed when the profile's `stack.capabilities.web_ui` or `stack.capabilities.native_ui` is an object. This file never permits a weaker assertion.

## Parameters

| Parameter | Default on the web | Default on native | Set in |
|---|---|---|---|
| `UI_CLASSES` | the widths 375, 810 and 1200 px | per supported platform: one phone and one tablet (desktop: one small and one large window), portrait, at the default and the largest supported text scale | web: `stack.capabilities.ui_qa.viewports`; native: `stack.capabilities.native_ui.device_classes` (read by people and agents, not by a script) |
| `SLOW_TEST_SECONDS` | 30 | 60 | `stack.ui_tests.slow_test_seconds` |

A class is a width on the web, and a device class, screen size, orientation, text scale or platform on native.

## Writing a test

1. **A behaviour runs once, in one class** (a save, a refusal, a conflict, a permission, an outage); on native, on one device class of one platform. Layout, visible controls and accessibility run in every class of `UI_CLASSES`.
2. **A behaviour runs in a further class only where something differs there:** the markup, the control or the code, or a message that must be in view; on native also the system behaviour (permission dialogs, push, deep links, back gesture, keyboard, store purchases, background and resume, offline). One comment says which. Each input mode a requirement names runs once, in a class that has the control, not in every class.
3. **The cheapest level that proves it:** unit, then component or widget, then integration in a browser, emulator or simulator, then a real device, only for what an emulator cannot prove. A UI test does not prove again what a cheaper test proves; it checks that the screen is wired to it.
4. **At most one wait for a cache or a time limit per test.** Several checks share the wait, and its length comes from a shared constant or helper, never a literal.
5. **Start-up is paid once per run, not per test:** emulator start, app build and install.
6. **A test over `SLOW_TEST_SECONDS`** has its reason in the plan or the SUMMARY.
7. **A test of authentication, permissions, consent, erasure or another risk domain** of `.planning/PRODUCT-BRIEF.md` is removed or merged only when a named test at least as strong remains, shown by mutants that turn red before and after.

## Choosing tests for a run

1. A phase-end run holds the new tests, the changed tests and the tests that check a changed screen. A changed shared component adds the tests of the screens that show it.
2. Every phase runs this short set, always; the whole run belongs only to the checks before the PR. A test that only passes through a changed screen on its way to something else, a hub such as the home screen or the main list included (it opens, starts or lands there after a sign-in, and checks nothing the phase changed), waits for that whole run. A test that also checks something the phase changed stays; when in doubt, it stays. Decide by reading its assertions, not its file name. The record lists the waiting tests as not run. Because the selector picks such a test, it waits only through a `scope:` line on an active owner decision whose answer names the record (`ownerDecision`, `scripts/lib/review-record.mjs`): one standing project-wide decision serves every phase, and the roadmap runner adds each record's path to it before the run, never the phase itself. Without that decision the selection runs as it is.
3. Every test a `scope:` line of the record names has a reason in the same record: `why: <spec> [<spec>...] # new | changed | opens <changed path>`. "Regression" is no reason. `scripts/run-selected-specs.mjs` checks the lines (`whyProblems`, `scripts/lib/why.mjs`): it refuses the run where `stack.ui_tests.require_why` is `true` and warns otherwise.
4. After a fix, only the failed tests and those covering the fix run again.
5. The whole suite runs once per milestone, on the final tree (`pre-pr-gates.md`).

## Time

After a run `scripts/run-selected-specs.mjs` prints the total test time, the time per file and every test over the limit (`timeReport`, `scripts/lib/ui-time.mjs`). It reads the `list` report of the browser runner (`Running N tests using W workers`, one line per test) and the JSON event lines (`testStart`, `testDone`) of a native test command run with `--machine`; for any other output it prints one "not read" line. It never changes the exit code.

## Review

The plan check applies "Writing a test". The final phase review compares the `why:` lines with the diff and reads the time per file.
