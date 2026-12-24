// Runs the UI specs a reviewed selection names (the phase-end run of .claude/rules/pre-pr-gates.md item 2): the
// stack.affected.specs selector over the record's base, plus the review's additions; never every spec (the whole suite is
// the milestone gate's UI run). Prints what runs and what does not, then the command; with nothing selected, no command.
// Usage: node scripts/run-selected-specs.mjs <record> -- <ui command> [args...]
//   record: the review record (scripts/lib/affected.mjs parseSelectionRecord); the spec paths are appended to the command.
//   A record's scope line needs an active owner decision in .planning/DECISIONS.md (at the git top level) naming the record.
//   With stack.ui_tests.require_why, each spec of a scope line needs a "why:" line (lib/why.mjs); without it a missing one is a warning.
//   With a budget in the selector config, a run above it needs "keep:" lines or an owner scope (lib/budget.mjs).
//   <record>.selection.json is written beside the record once the selector has run (a usage, config, record, ledger, scope, why or
//   selector error writes nothing and removes a record of an earlier run), refused by the budget or not: what the selector chose, why per changed path, hub and
//   cuts (the candidates a cap dropped, with the cap) and budget outcome, the HEAD sha and a sha256 of the selector config. The phase keeps it.
// After the run it prints the time per spec file and the tests over the slow limit, where the output can be read (lib/ui-time.mjs);
// the command's standard output passes through a pipe for that, and the report never changes the exit code.
// Exit: the command's exit code; 0 when nothing is selected (no command starts: a UI command given no spec arguments
// runs every spec); 2 for a usage, config, record, ledger, scope, why, selector, review-addition or budget error (nothing runs).
// style-gate:edge process entry point: reads the record, spawns the UI command and sets the exit code
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { budgetedRun, checkBudget } from './lib/budget.mjs';
import { clearRecord, recordPaths, saveRecord as saveSelection } from './lib/saved-record.mjs';
import { ownerDecision, parseSelectionRecord, planRun, runAffected } from './lib/affected.mjs';
import { timeReport } from './lib/ui-time.mjs';
import { parseUiTests, whyProblems } from './lib/why.mjs';

const fail = (error) => ({ ok: false, error });
const done = (value) => ({ ok: true, value });

function readRecord(file) {
  try { return done(fs.readFileSync(file, 'utf8')); } catch { return fail(`record ${JSON.stringify(file)} unreadable`); }
}

const LEDGER = '.planning/DECISIONS.md';
const cells = (line) => line.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
function repoTop() {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  return r.status === 0 ? done(r.stdout.trim()) : fail('not inside a git repository');
}

function readLedger(top) {
  try {
    const table = fs.readFileSync(path.join(top, LEDGER), 'utf8').split('## Assumptions')[0].split('\n').filter((l) => /^\| D-/.test(l));
    return done(table.map(cells).map(([id, , , answer, source, status]) => ({ id, kind: 'decision', answer, source, status })));
  } catch { return fail(`ledger ${LEDGER} unreadable`); }
}

function readConfig(top) {
  try { return JSON.parse(fs.readFileSync(path.join(top, '.planning', 'config.json'), 'utf8')); } catch { return null; }
}

function ownerTitle(top) {
  const title = readConfig(top)?.project?.owner_title;
  return typeof title === 'string' && title.trim() !== '' ? title.trim() : 'owner';
}

function uiTests() {
  const top = repoTop();
  if (!top.ok) return top;
  const settings = parseUiTests(readConfig(top.value)?.stack?.ui_tests);
  return settings.ok ? done({ ...settings.value, root: top.value }) : settings;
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
  const cleared = clearRecord(`${file}.selection.json`);
  if (!cleared.ok) return cleared;
  const text = readRecord(file);
  if (!text.ok) return text;
  const record = parseSelectionRecord(text.value);
  if (!record.ok) return record;
  const decided = checkScope(record.value.scope, file);
  if (!decided.ok) return decided;
  const settings = uiTests();
  if (!settings.ok) return settings;
  const affected = runAffected('specs', record.value.base, recordPaths(file));
  if (!affected.ok) return affected;
  const { selection, candidates, changed, budget, head, digest } = affected.value;
  const run = planRun({ selection, candidates, additions: record.value.additions, scope: record.value.scope });
  if (!run.ok) return run;
  const added = new Set(record.value.additions.map((a) => a.file));
  const scoped = record.value.scope ? run.value.run.filter((f) => !added.has(f)) : [];
  const why = whyProblems(text.value, { scoped, changed });
  if (settings.value.requireWhy && why.length > 0) return fail(why.join('; '));
  const kept = checkBudget({ run: budgetedRun(run.value.run, selection), candidates, budget, keeps: record.value.keeps, changed, scoped: record.value.scope !== undefined, widenedBy: selection.widenedBy });
  return done({ command, file, record: record.value, selection, kept, head, digest, unexplained: why, settings: settings.value, ...run.value });
}

const saveRecord = (planned) => saveSelection(`${planned.file}.selection.json`, planned);

function report({ record, selection, run, notRun, dropped, kept, unexplained }) {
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
    ...unexplained.map((w) => `WARNING ${w} (refused once stack.ui_tests.require_why is true)`),
    ...record.keeps.map((k) => `  ${k.file} # keep: ${k.path}: ${k.behaviour}`),
  ].join('\n');
}

// A process the command leaves behind may hold the pipe open: the output is read for at most this long after the command ends.
const DRAIN_MS = 1000;

// Runs the command with its standard output passed through and kept. The value is { code, output }.
function runUi([cmd, ...args]) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['inherit', 'pipe', 'inherit'] });
    const chunks = [];
    const finish = (code) => { child.stdout.destroy(); resolve({ code, output: Buffer.concat(chunks).toString('utf8') }); };
    child.stdout.on('data', (chunk) => { chunks.push(chunk); process.stdout.write(chunk); });
    child.on('error', () => finish(2));
    child.on('exit', (status) => {
      const timer = setTimeout(() => finish(status ?? 1), DRAIN_MS);
      child.on('close', () => { clearTimeout(timer); finish(status ?? 1); });
    });
  });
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
  process.stdout.on('error', () => {}); // a reader that closed the pipe must not change the exit code
  const { code, output } = await runUi([...planned.value.command, ...planned.value.args]);
  process.stdout.write(`${output === '' || output.endsWith('\n') ? '' : '\n'}${timeReport(output, planned.value.settings)}\n`);
  process.exitCode = code;
}
