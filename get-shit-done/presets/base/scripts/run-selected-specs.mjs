// Runs the UI specs a reviewed selection names (the phase-end run of .claude/rules/pre-pr-gates.md item 2): the
// stack.affected.specs selector over the record's base, plus the review's additions; never every spec (the whole suite is
// the milestone gate's UI run). Prints what runs and what does not, then the command; with nothing selected, no command.
// Usage: node scripts/run-selected-specs.mjs <record> -- <ui command> [args...]
//   record: the review record (scripts/lib/affected.mjs parseSelectionRecord); the spec paths are appended to the command.
//   A record's scope line needs an active owner decision in .planning/DECISIONS.jsonl (at the git top level) naming the record.
//   With a budget in the selector config, a run above it needs "keep:" lines or an owner scope (lib/budget.mjs).
//   <record>.selection.json is written beside the record once the selector has run (a usage, record, ledger, scope or
//   selector error writes nothing), refused by the budget or not: what the selector chose, why per changed path, hub and
//   cuts (the candidates a cap dropped, with the cap) and budget outcome, the HEAD sha and a sha256 of the selector config. The phase keeps it.
// Exit: the command's exit code; 0 when nothing is selected (no command starts: a UI command given no spec arguments
// runs every spec); 2 for a usage, record, ledger, scope, selector, review-addition or budget error (nothing runs).
// style-gate:edge process entry point: reads the record, spawns the UI command and sets the exit code
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { checkBudget } from './lib/budget.mjs';
import { capCuts, ownerDecision, parseSelectionRecord, planRun, runAffected } from './lib/affected.mjs';

const fail = (error) => ({ ok: false, error });
const done = (value) => ({ ok: true, value });

function readRecord(file) {
  try { return done(fs.readFileSync(file, 'utf8')); } catch { return fail(`record ${JSON.stringify(file)} unreadable`); }
}

const LEDGER = '.planning/DECISIONS.jsonl';
function repoTop() {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  return r.status === 0 ? done(r.stdout.trim()) : fail('not inside a git repository');
}

function readLedger(top) {
  try {
    return done(fs.readFileSync(path.join(top, LEDGER), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l)));
  } catch { return fail(`ledger ${LEDGER} unreadable or not JSON lines`); }
}

function ownerTitle(top) {
  try {
    const title = JSON.parse(fs.readFileSync(path.join(top, '.planning', 'config.json'), 'utf8'))?.project?.owner_title;
    return typeof title === 'string' && title.trim() !== '' ? title.trim() : 'owner';
  } catch { return 'owner'; }
}

const checkScope = (scope, file) => {
  if (!scope) return done(null);
  const top = repoTop();
  if (!top.ok) return top;
  const rows = readLedger(top.value);
  const record = path.relative(top.value, path.resolve(file)).split(path.sep).join('/');
  return rows.ok ? ownerDecision(rows.value, scope.decision, record, ownerTitle(top.value)) : rows;
};

function plan(argv) {
  const [file, sep, ...command] = argv.slice(2);
  if (!file || sep !== '--' || command.length === 0) return fail('usage: run-selected-specs.mjs <record> -- <ui command> [args...]');
  const text = readRecord(file);
  if (!text.ok) return text;
  const record = parseSelectionRecord(text.value);
  if (!record.ok) return record;
  const decided = checkScope(record.value.scope, file);
  if (!decided.ok) return decided;
  const affected = runAffected('specs', record.value.base);
  if (!affected.ok) return affected;
  const { selection, candidates, changed, budget, head, digest } = affected.value;
  const run = planRun({ selection, candidates, additions: record.value.additions, scope: record.value.scope });
  if (!run.ok) return run;
  const kept = checkBudget({ run: run.value.run, candidates, budget, keeps: record.value.keeps, changed, scoped: record.value.scope !== undefined, widenedBy: selection.widenedBy });
  return done({ command, file, record: record.value, selection, kept, head, digest, ...run.value });
}

const savedRecord = ({ record, selection, run, notRun, dropped, kept, head, digest }) => ({
  base: record.base,
  head,
  config: digest,
  selection: { full: selection.full, reason: selection.reason, buckets: selection.buckets, files: selection.files },
  paths: selection.paths ?? [],
  hubs: selection.hubs ?? [],
  cuts: capCuts(selection.cuts ?? []),
  why: selection.why,
  run, notRun, dropped,
  additions: record.additions,
  keeps: record.keeps,
  scope: record.scope ?? null,
  budget: kept.ok ? kept.value : { outcome: 'refused', error: kept.error },
});

function saveRecord(planned) {
  const target = `${planned.file}.selection.json`;
  try { fs.writeFileSync(target, `${JSON.stringify(savedRecord(planned), null, 2)}\n`); return done(target); } catch { return fail(`saved record ${JSON.stringify(target)} not writable`); }
}

function report({ record, selection, run, notRun, dropped, kept }) {
  const added = record.additions.map((a) => `  ${a.file} # review: ${a.reason}`);
  const scope = record.scope ? [`SCOPE owner decision ${record.scope.decision} (replaces the derived set): ${record.scope.patterns.join(' ')}`] : [];
  const unreached = `not reached by the diff from ${record.base} and not added by the review`;
  const why = dropped.length > 0 ? `${notRun.length} ${unreached}; ${dropped.length} selected, not run by owner decision ${record.scope.decision}` : unreached;
  return [
    `ui-selection: base ${record.base}; full ${selection.full}; reason ${selection.reason}; buckets ${selection.buckets.join(', ') || 'none'}`,
    ...scope,
    `RUN ${run.length}:`, ...run.map((f) => `  ${f}`),
    `REVIEW ADDED ${record.additions.length}:`, ...added,
    `NOT RUN ${notRun.length + dropped.length} (${why}):`,
    ...dropped.map((f) => `  ${f} # owner decision ${record.scope.decision}`), ...notRun.map((f) => `  ${f}`),
    `WHY ${selection.why.length} (the rule behind each selected bucket):`, ...selection.why.map((w) => `  ${w}`),
    ...(selection.paths ? [`PATHS ${selection.paths.length} (what each changed path selected):`, ...selection.paths.map((w) => `  ${w}`)] : []),
    ...(selection.cuts?.length > 0 ? [`CUT ${selection.cuts.length} (candidates a cap dropped from a path's reach; the saved record lists them):`, ...selection.cuts.map((c) => `  ${c.path}: ${c.cause}, ${c.files.length} dropped`)] : []),
    `BUDGET ${kept.ok ? kept.value.outcome : 'refused'}`,
    ...record.keeps.map((k) => `  ${k.file} # keep: ${k.path}: ${k.behaviour}`),
  ].join('\n');
}

const planned = plan(process.argv);
const saved = planned.ok ? saveRecord(planned.value) : planned;
const refusal = [planned, saved, planned.ok ? planned.value.kept : planned].find((x) => !x.ok);
if (refusal) {
  if (planned.ok) process.stdout.write(`${report(planned.value)}\n`);
  process.stderr.write(`run-selected-specs: ${refusal.error}\n`);
  process.exitCode = 2;
} else if (planned.value.args.length === 0) {
  process.stdout.write(`${report(planned.value)}\nno spec selected: the UI command is not started\n`);
} else {
  process.stdout.write(`${report(planned.value)}\n`);
  const [cmd, ...args] = planned.value.command;
  const r = spawnSync(cmd, [...args, ...planned.value.args], { stdio: 'inherit' });
  process.exitCode = r.error ? 2 : (r.status ?? 1);
}
