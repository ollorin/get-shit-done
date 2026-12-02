// Runs the UI specs a reviewed selection names: the stack.affected.specs selector over the record's base, plus the review's
// additions; no run-every-spec outcome (a harness or unmapped path widens to the named buckets; the whole suite is the UI
// command run by hand). Prints what runs and what does not, then the command.
// Usage: node scripts/run-selected-specs.mjs <record> -- <ui command> [args...]
//   record: the review record (scripts/lib/affected.mjs parseSelectionRecord); the spec paths are appended to the command.
// Exit: the command's exit code; 2 for a usage, record, selector or review-addition error (nothing runs).
// style-gate:edge process entry point: reads the record, spawns the UI command and sets the exit code
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { parseSelectionRecord, planRun, runAffected } from './lib/affected.mjs';

const fail = (error) => ({ ok: false, error });
const done = (value) => ({ ok: true, value });

function readRecord(file) {
  try { return done(fs.readFileSync(file, 'utf8')); } catch { return fail(`record ${JSON.stringify(file)} unreadable`); }
}

function plan(argv) {
  const [file, sep, ...command] = argv.slice(2);
  if (!file || sep !== '--' || command.length === 0) return fail('usage: run-selected-specs.mjs <record> -- <ui command> [args...]');
  const text = readRecord(file);
  if (!text.ok) return text;
  const record = parseSelectionRecord(text.value);
  if (!record.ok) return record;
  const affected = runAffected('specs', record.value.base);
  if (!affected.ok) return affected;
  const { selection, candidates } = affected.value;
  const run = planRun({ selection, candidates, additions: record.value.additions });
  return run.ok ? done({ command, record: record.value, selection, ...run.value }) : run;
}

function report({ record, selection, run, notRun }) {
  const added = record.additions.map((a) => `  ${a.file} # review: ${a.reason}`);
  return [
    `ui-selection: base ${record.base}; full ${selection.full}; reason ${selection.reason}; buckets ${selection.buckets.join(', ') || 'none'}`,
    `RUN ${run.length}:`, ...run.map((f) => `  ${f}`),
    `REVIEW ADDED ${record.additions.length}:`, ...added,
    `NOT RUN ${notRun.length} (not reached by the diff from ${record.base} and not added by the review):`, ...notRun.map((f) => `  ${f}`),
    `WHY ${selection.why.length} (the rule behind each selected bucket):`, ...selection.why.map((w) => `  ${w}`),
  ].join('\n');
}

const planned = plan(process.argv);
if (!planned.ok) {
  process.stderr.write(`run-selected-specs: ${planned.error}\n`);
  process.exitCode = 2;
} else {
  process.stdout.write(`${report(planned.value)}\n`);
  const [cmd, ...args] = planned.value.command;
  const r = spawnSync(cmd, [...args, ...planned.value.args], { stdio: 'inherit' });
  process.exitCode = r.error ? 2 : (r.status ?? 1);
}
