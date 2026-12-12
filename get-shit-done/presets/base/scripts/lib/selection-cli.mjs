// Entry of scripts/affected-specs.mjs and scripts/affected-tests.mjs: prints the selection as one JSON line.
// Usage: <script> <base-ref> [<record>]   (base-ref required: diffs merge-base(base-ref, HEAD) to the working tree)
//   record: the review record (review-record.mjs; its keep lines serve a budget). With a record, <record>.<key>.selection.json is
//   written once the selector has run (a stale one is removed first, so a refused or failed run leaves none) (saved-record.mjs), refused by the budget or not. Without a record a budget configured
//   in the selector config still applies, with no keep lines. No budget key: no check.
// The printed files are the run: the selection plus the record's add: lines.
// Exit: 0 selected (and within the budget), 2 config, base, git, record or budget failure.
// style-gate:edge process entry point: reads the record, writes the saved record and the output
import fs from 'node:fs';
import { checkBudget, budgetedRun } from './budget.mjs';
import { runAffected } from './affected.mjs';
import { parseSelectionRecord, planRun } from './review-record.mjs';
import { clearRecord, recordPaths, saveRecord } from './saved-record.mjs';
import { done, fail } from './result.mjs';

function readRecord(file, base) {
  if (file === undefined) return done({ base, additions: [], keeps: [] });
  try { return parseSelectionRecord(fs.readFileSync(file, 'utf8')); } catch { return fail(`record ${JSON.stringify(file)} unreadable`); }
}

function plan(key, argv) {
  const cleared = argv[3] === undefined ? done(null) : clearRecord(`${argv[3]}.${key}.selection.json`);
  if (!cleared.ok) return cleared;
  const record = readRecord(argv[3], argv[2]);
  if (!record.ok) return record;
  const affected = runAffected(key, argv[2], argv[3] === undefined ? [] : recordPaths(argv[3]));
  if (!affected.ok) return affected;
  const { selection, candidates, changed, budget, head, digest } = affected.value;
  const run = planRun({ selection, candidates, additions: record.value.additions, scope: null });
  if (!run.ok) return run;
  const kept = selection.wholeSuite ? done({ outcome: 'whole suite' }) : checkBudget({ run: budgetedRun(run.value.run, selection), candidates, budget, keeps: record.value.keeps, changed, scoped: false, widenedBy: selection.widenedBy });
  return done({ record: record.value, selection, kept, head, digest, ...run.value });
}

export function main(key, argv) {
  const planned = plan(key, argv);
  const saved = planned.ok && argv[3] !== undefined ? saveRecord(`${argv[3]}.${key}.selection.json`, planned.value) : planned;
  const refusal = [planned, saved, planned.ok ? planned.value.kept : planned].find((x) => !x.ok);
  if (refusal) {
    process.stderr.write(`affected-${key}: ${refusal.error}\n`);
    return 2;
  }
  process.stdout.write(`${JSON.stringify({ ...planned.value.selection, files: planned.value.run })}\n`);
  return 0;
}
