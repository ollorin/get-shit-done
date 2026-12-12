// Targeted UI QA: prints the specs a diff affects as one JSON line { full, files, buckets, reason }.
// Usage: node scripts/affected-specs.mjs <base-ref> [<record>]   (see scripts/lib/selection-cli.mjs). Exit: 0 selected, 2 config, base, git, record or budget failure.
// Config: stack.affected.specs in .planning/config.json (selection rules in scripts/lib/affected.mjs).
import { main } from './lib/selection-cli.mjs';

process.exitCode = main('specs', process.argv);
