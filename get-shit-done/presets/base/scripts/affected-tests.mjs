// Affected tests: prints the tests a diff affects as one JSON line { full, files, buckets, reason }.
// Usage: node scripts/affected-tests.mjs <base-ref> [<record>]   (base-ref required: diffs merge-base(base-ref, HEAD) to the working tree; record: review record for the budget, see scripts/lib/selection-cli.mjs). Exit: 0 selected, 2 config, base, git, record or budget failure.
// Config: stack.affected.tests in .planning/config.json (selection rules in scripts/lib/affected.mjs).
import { main } from './lib/selection-cli.mjs';

process.exitCode = main('tests', process.argv);
