#!/usr/bin/env node
'use strict';
// Decision ledger + non-blocking owner question queue. Contract: references/decisions-protocol.md.
// The ledger is the store's decisions table (one JSON record per id in `data`); .planning/DECISIONS.md is its generated view.
// The store's text dump (.planning/state/decisions.jsonl) is the backup; a legacy DECISIONS.jsonl is read only once by `state migrate`. No LLM.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadProfile, getProfileValue } = require('./project-profile.js');
const store = require('./state-store.js');

const PREFIX = { decision: 'D', assumption: 'A', rework: 'R' };
const REVERSIBILITY = ['cheap', 'costly', 'irreversible'];
const STATUS = {
  decision: ['active', 'superseded'],
  assumption: ['open', 'confirmed', 'overridden'],
  rework: ['open', 'accepted', 'done'],
};
const RETIRED = { decision: 'superseded', assumption: 'overridden' };
const PHASE_RE =/^\d+[a-z]?(\.\d+)?$/;
const MUTATING = new Set(['add', 'map', 'answer', 'close', 'amend', 'supersede']);
const FLAGS = {
  validate: ['mapped', 'milestone'],
  add: ['kind', 'source', 'prd', 'question', 'phases', 'global', 'milestone', 'answer', 'default', 'options', 'reversibility', 'ts'],
  map: ['phases', 'global', 'milestone', 'validates'],
  answer: ['value', 'confirm', 'accept-as-built', 'completed', 'in-progress', 'phases-dir', 'ts'],
  list: ['phase', 'open', 'json'],
  gate: ['phase'],
  'check-plan': ['phase'],
  reworks: [],
  close: ['status'],
  digest: ['mark', 'mark-only'],
  render: ['out'],
  amend: ['question', 'answer', 'default', 'phases', 'global', 'milestone', 'source'],
  supersede: ['answer', 'question', 'source', 'phases', 'global'],
};
for (const flags of Object.values(FLAGS)) flags.push('cwd');
const USAGE = 'usage: decisions.js <command> [flags]\n'
  + Object.entries(FLAGS).map(([c, f]) => `  ${c} ${f.map((x) => `[--${x}]`).join(' ')}${c === 'check-plan' ? ' <PLAN.md>... (--phase N and at least one plan file are required)' : ''}`).join('\n')
  + '\n  amend D-NN|D-xxxxxx|A-NN|A-xxxxxx: rewrite fields of a row in place; supersede <same id> --answer A --source S: new D- row replaces it'
  + '\n  exit 2 = gate parks the phase, 64 = usage, 1 = error or unknown flag\n';
// One owner of the id suffix: numbered (legacy, never renumbered) or a random letter, digit and 4 of [a-z0-9].
const ID_SUFFIX = '(?:\\d+|[a-z]\\d[a-z0-9]{4})';
const CITE_RE = new RegExp(`\\b[DA]-${ID_SUFFIX}\\b`, 'g');

const str = (v) => typeof v === 'string' && v.trim() !== '';

// Imports only: the JSONL lines of a legacy ledger; the last line per id wins, a repeated id of another record is an error.
function parseLedger(text) {
  const errors = [];
  const byId = new Map();
  text.split('\n').forEach((line, i) => {
    if (line.trim() === '') return;
    try {
      const rec = JSON.parse(line);
      if (!rec || typeof rec !== 'object' || !str(rec.id)) throw new Error('record has no id');
      const first = byId.get(rec.id);
      if (first && (first.ts !== rec.ts || first.kind !== rec.kind)) {
        throw new Error(`duplicate id ${rec.id}: a different record (ts/kind differ from the first line)`);
      }
      byId.delete(rec.id);
      byId.set(rec.id, rec);
    } catch (e) {
      errors.push(`line ${i + 1}: ${e.message}`);
    }
  });
  return { records: [...byId.values()], errors };
}

const load = (db) => db.prepare('SELECT data FROM decisions ORDER BY rowid').all().map((r) => JSON.parse(r.data));

// Upserts one record; `replace: false` keeps a row that exists (imports never overwrite).
function put(db, r, { replace = true } = {}) {
  const onConflict = replace
    ? `DO UPDATE SET kind = excluded.kind, source = excluded.source, question = excluded.question, answer = excluded.answer, reversibility = excluded.reversibility, data = excluded.data`
    : 'DO NOTHING';
  db.prepare(`INSERT INTO decisions (id, kind, source, question, answer, reversibility, data) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) ${onConflict}`)
    .run(r.id, r.kind, r.source ?? '', r.question ?? '', r.answer ?? r.default ?? '', r.reversibility ?? '', JSON.stringify(r));
}

function validate(records, opts = {}) {
  const errors = [];
  const ids = new Map(records.map((r) => [r.id, r]));
  for (const r of records) {
    const e = (m) => errors.push(`${r.id}: ${m}`);
    const prefix = PREFIX[r.kind];
    if (!prefix) { e(`unknown kind "${r.kind}"`); continue; }
    if (!new RegExp(`^${prefix}-${ID_SUFFIX}$`).test(r.id)) e(`id does not match ${prefix}-NN|${prefix}-xxxxxx for kind ${r.kind}`);
    if (!str(r.ts) || Number.isNaN(Date.parse(r.ts))) e('ts is not an ISO timestamp');
    if (!STATUS[r.kind].includes(r.status)) e(`status "${r.status}" not in ${STATUS[r.kind].join('|')}`);
    if (!Array.isArray(r.phases) || r.phases.some((p) => typeof p !== 'string' || !PHASE_RE.test(p))) {
      e('phases must be an array of phase-number strings');
    }
    if (r.validates !== undefined
      && (!Array.isArray(r.validates) || r.validates.some((p) => !Array.isArray(r.phases) || !r.phases.includes(p)))) {
      e('validates must be a subset of phases');
    }
    if (r.kind !== 'rework') {
      if (!str(r.question)) e('question is empty');
      if (!str(r.source)) e('source is empty');
      if (opts.mapped && (opts.milestone === undefined || r.milestone === opts.milestone)
        && Array.isArray(r.phases) && r.phases.length === 0 && r.global !== true
        && r.status !== 'superseded' && r.status !== 'overridden') {
        e('no consuming phase: set phases or global:true (decisions.js map)');
      }
    }
    if (r.kind === 'decision') {
      if (!str(r.answer)) e('answer is empty');
      if (r.status === 'superseded' && !(ids.get(r.superseded_by) || {}).kind) e('superseded without a valid superseded_by');
    }
    if (r.kind === 'assumption') {
      if (!str(r.default)) e('default is empty: an assumption must record the default chosen');
      if (!REVERSIBILITY.includes(r.reversibility)) e(`reversibility not in ${REVERSIBILITY.join('|')}`);
      if (r.status !== 'open' && !str(r.answer)) e(`status ${r.status} without an answer`);
      if (r.status === 'overridden' && (ids.get(r.resolved_by) || {}).kind !== 'decision') {
        e('overridden without resolved_by pointing at a decision');
      }
    }
    if (r.kind === 'rework') {
      if ((ids.get(r.assumption) || {}).kind !== 'assumption') e('assumption id does not exist');
      if ((ids.get(r.decision) || {}).kind !== 'decision') e('decision id does not exist');
      if (!Array.isArray(r.phases) || r.phases.length === 0) e('rework names no phase');
    }
  }
  return errors;
}

// A random id, redrawn while the records already hold it (a local collision); a cross-clone one is a two-head conflict.
function nextId(records, kind, rand = crypto.randomInt) {
  const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
  const DIGITS = '0123456789';
  const ALNUM = LETTERS + DIGITS;
  const pick = (chars) => chars[rand(chars.length)];
  const draw = () => `${pick(LETTERS)}${pick(DIGITS)}${pick(ALNUM)}${pick(ALNUM)}${pick(ALNUM)}${pick(ALNUM)}`;
  const taken = new Set(records.map((r) => r.id));
  let id;
  do { id = `${PREFIX[kind]}-${draw()}`; } while (taken.has(id));
  return id;
}

const binding = (r) => (r.kind === 'decision' && r.status === 'active')
  || (r.kind === 'assumption' && (r.status === 'open' || r.status === 'confirmed'));

function forPhase(records, phase) {
  return records.filter((r) => binding(r) && (r.phases.includes(String(phase)) || r.global === true));
}

function detectPhaseState(phasesDir) {
  const completed = [];
  const inProgress = [];
  if (!fs.existsSync(phasesDir)) return { completed, inProgress };
  for (const d of fs.readdirSync(phasesDir)) {
    const m = /^(\d+[a-z]?(?:\.\d+)?)-/.exec(d);
    if (!m) continue;
    const files = fs.readdirSync(path.join(phasesDir, d));
    if (files.some((f) => f.endsWith('-VERIFICATION.md'))) completed.push(m[1]);
    else if (files.some((f) => /-\d{2,}[a-z]?-PLAN\.md$/i.test(f) || f === 'PLAN.md')) inProgress.push(m[1]);
  }
  return { completed, inProgress };
}

// Late-answer rule (decisions-protocol.md "Answers"): the outcome is computed, never judged.
function answer(db, id, value, opts = {}) {
  const records = load(db);
  const a = records.find((r) => r.id === id);
  if (opts.confirm !== true && String(value).trim() === '') throw new Error('empty answer: pass a value or --confirm');
  if (!a || a.kind !== 'assumption') throw new Error(`${id} is not an assumption in the ledger`);
  if (a.status !== 'open') throw new Error(`${id} is already ${a.status}`);
  const ts = opts.ts || new Date().toISOString();
  const same = opts.confirm === true || value.trim().toLowerCase() === a.default.trim().toLowerCase();
  if (same) {
    put(db, { ...a, status: 'confirmed', answer: a.default, answered_ts: ts });
    return { outcome: 'confirmed', id };
  }
  const d = {
    id: nextId(records, 'decision'), kind: 'decision', ts, source: 'owner-answer', prd: a.prd || null,
    question: a.question, answer: value.trim(), phases: a.phases, status: 'active', supersedes: id,
    ...(a.global === true ? { global: true } : {}),
  };
  put(db, d);
  put(db, { ...a, status: 'overridden', answer: value.trim(), answered_ts: ts, resolved_by: d.id });
  const state = opts.state || { completed: [], inProgress: [] };
  const built = a.phases.filter((p) => state.completed.includes(p));
  const planning = a.phases.filter((p) => state.inProgress.includes(p));
  if (built.length > 0) {
    const accept = opts.acceptAsBuilt === true;
    const r = {
      id: nextId(records, 'rework'), kind: 'rework', ts, assumption: id, decision: d.id, phases: built,
      reversibility: a.reversibility, status: accept ? 'accepted' : 'open',
    };
    put(db, r);
    return { outcome: accept ? 'accepted-as-built' : 'rework', id, decision: d.id, rework: r.id, phases: built, replan: planning };
  }
  if (planning.length > 0) return { outcome: 'replan', id, decision: d.id, phases: planning };
  return { outcome: 'applied', id, decision: d.id };
}

function checkPlan(records, phase, planTexts) {
  const ids = new Map(records.map((r) => [r.id, r]));
  const cited = new Set(planTexts.flatMap((t) => t.match(CITE_RE) || []));
  // Rows logged from plan-check leftovers (source 'plan-check') are recorded, not required citations.
  const required = forPhase(records, phase).filter((r) => r.phases.includes(String(phase)) && r.source !== 'plan-check');
  const missing = required.filter((r) => !cited.has(r.id)).map((r) => r.id);
  const unknown = [...cited].filter((id) => !ids.has(id));
  const stale = [...cited].filter((id) => ids.has(id) && !binding(ids.get(id)))
    .map((id) => ({ id, use: ids.get(id).superseded_by || ids.get(id).resolved_by || null }));
  return { pass: missing.length + unknown.length + stale.length === 0, phase: String(phase), missing, unknown, stale };
}

function digest(records) {
  const open = records.filter((r) => r.kind === 'assumption' && r.status === 'open' && !r.notified_ts);
  const lines = open.map((r) => `${r.id} [${r.phases.length ? 'phase ' + r.phases.join(',') : 'milestone'}, ${r.reversibility}] ${r.question}\n  default: ${r.default}${Array.isArray(r.options) && r.options.length ? '\n  options: ' + r.options.join(' / ') : ''}`);
  const head = `GSD: ${open.length} open question(s). Work continues on the defaults. Answer any time: /gsd:decide A-NN <answer> (or "A-NN ok").`;
  return { open, text: open.length ? [head, ...lines].join('\n') : '' };
}

function ownerTitle(cwd) {
  try {
    const title = getProfileValue(loadProfile(cwd), 'project.owner_title');
    return typeof title === 'string' && title.trim() !== '' ? title : 'owner';
  } catch {
    return 'owner';
  }
}

function render(records, title = 'owner') {
  const cell = (s) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const ph = (r) => (r.global ? 'all' : r.phases.join(', '));
  const of = (kind) => records.filter((r) => r.kind === kind);
  return [
    '# Decisions', '', 'Generated from the GSD store (the decisions table). Do not edit.', '',
    '## Binding decisions', '', '| id | phases | question | answer | source | status |', '|---|---|---|---|---|---|',
    ...of('decision').map((r) => `| ${r.id} | ${ph(r)} | ${cell(r.question)} | ${cell(r.answer)} | ${cell(r.source)} | ${r.status} |`), '',
    `## Assumptions (open = question queued for the ${title})`, '', '| id | phases | question | default | reversibility | status | answer |', '|---|---|---|---|---|---|---|',
    ...of('assumption').map((r) => `| ${r.id} | ${ph(r)} | ${cell(r.question)} | ${cell(r.default)} | ${r.reversibility} | ${r.status} | ${cell(r.answer)} |`), '',
    '## Rework tickets', '', '| id | assumption | decision | phases | status |', '|---|---|---|---|---|',
    ...of('rework').map((r) => `| ${r.id} | ${r.assumption} | ${r.decision} | ${r.phases.join(', ')} | ${r.status} |`), '',
  ].join('\n');
}

function parseArgs(argv) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) flags[k] = argv[++i];
      else flags[k] = true;
    } else pos.push(argv[i]);
  }
  return { flags, pos };
}

const list = (v) => (typeof v === 'string' && v !== '' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);

// DECISIONS.md as the store renders it now: marker first, rows by numeric id.
function writeView(db, cwd, out = path.join(cwd, '.planning', 'DECISIONS.md')) {
  const records = load(db).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${store.VIEW_MARKER}\n${render(records, ownerTitle(cwd))}`);
  return out;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const { flags, pos } = parseArgs(rest);
  const known = FLAGS[cmd];
  if (!known) { process.stderr.write(USAGE); return 64; }
  const unknown = Object.keys(flags).filter((k) => !known.includes(k));
  if (unknown.length > 0) throw new Error(`unknown flag(s) for ${cmd}: ${unknown.map((k) => `--${k}`).join(', ')} (accepted: ${known.map((k) => `--${k}`).join(' ')})`);
  if (typeof flags.cwd === 'string') process.chdir(path.resolve(flags.cwd));
  const db = store.openStore(process.cwd());
  try {
    const mutating = MUTATING.has(cmd) || (cmd === 'digest' && (flags.mark === true || flags['mark-only'] === true));
    if (!mutating) return run(cmd, flags, pos, db);
    return store.tx(db, () => {
      const code = run(cmd, flags, pos, db);
      writeView(db, process.cwd());
      return code;
    });
  } finally {
    db.close();
  }
}

function run(cmd, flags, pos, db) {
  const out = (o) => process.stdout.write((typeof o === 'string' ? o : JSON.stringify(o)) + '\n');
  const records = load(db);

  if (cmd === 'validate') {
    const errors = validate(records, { mapped: flags.mapped === true, milestone: str(flags.milestone) ? flags.milestone : undefined });
    out({ pass: errors.length === 0, records: records.length, errors });
    return errors.length === 0 ? 0 : 1;
  }

  if (cmd === 'add') {
    const kind = flags.kind;
    if (!PREFIX[kind] || kind === 'rework') throw new Error('--kind decision|assumption');
    const rec = {
      id: nextId(records, kind), kind, ts: flags.ts || new Date().toISOString(), source: flags.source,
      prd: flags.prd || null, question: flags.question, phases: list(flags.phases),
      ...(flags.global === true ? { global: true } : {}),
      ...(str(flags.milestone) ? { milestone: flags.milestone } : {}),
      ...(kind === 'decision' ? { answer: flags.answer, status: 'active' }
        : { default: flags.default, options: list(flags.options), reversibility: flags.reversibility, status: 'open' }),
    };
    const errs = validate([...records, rec]).filter((m) => m.startsWith(rec.id + ':'));
    if (errs.length) { out({ pass: false, errors: errs }); return 1; }
    put(db, rec);
    out(rec);
    return 0;
  }
  if (cmd === 'map') {
    const rec = records.find((r) => r.id === pos[0]);
    if (!rec) throw new Error(`unknown id ${pos[0]}`);
    const next = { ...rec, phases: list(flags.phases) };
    if (flags.global === true) next.global = true; else delete next.global;
    if (str(flags.milestone)) next.milestone = flags.milestone;
    if (str(flags.validates)) next.validates = list(flags.validates); else delete next.validates;
    const errs = validate([next]).filter((m) => m.startsWith(next.id + ': validates'));
    if (errs.length) { out({ pass: false, errors: errs }); return 1; }
    put(db, next);
    out(next);
    return 0;
  }
  if (cmd === 'answer') {
    const explicit = flags.completed !== undefined || flags['in-progress'] !== undefined;
    const state = explicit
      ? { completed: list(flags.completed), inProgress: list(flags['in-progress']) }
      : detectPhaseState(flags['phases-dir'] || path.join('.planning', 'phases'));
    out(answer(db, pos[0], String(flags.value === undefined ? '' : flags.value), {
      confirm: flags.confirm === true, acceptAsBuilt: flags['accept-as-built'] === true, state, ts: flags.ts,
    }));
    return 0;
  }
  if (cmd === 'list') {
    let rows = flags.phase ? forPhase(records, flags.phase) : records.filter(binding);
    if (flags.open === true) rows = rows.filter((r) => r.kind === 'assumption' && r.status === 'open');
    if (flags.json === true) { out(rows); return 0; }
    rows.forEach((r) => out(`${r.id} [${r.global ? 'all' : r.phases.join(',')}] ${r.question} => ${r.kind === 'decision' ? r.answer : `${r.default} (assumed, ${r.reversibility}${r.status === 'confirmed' ? ', confirmed' : ''})`}`));
    return 0;
  }
  if (cmd === 'amend' || cmd === 'supersede') {
    const old = records.find((r) => r.id === pos[0] && RETIRED[r.kind]);
    if (!old) throw new Error(`${cmd} D-NN|A-NN: ${pos[0]} is not a decision or assumption in the ledger`);
    const ts = new Date().toISOString();
    const edits = {
      ...(str(flags.question) ? { question: flags.question } : {}),
      ...(str(flags.answer) ? { answer: flags.answer } : {}),
      ...(str(flags.default) ? { default: flags.default } : {}),
      ...(flags.phases !== undefined ? { phases: list(flags.phases) } : {}),
      ...(str(flags.milestone) ? { milestone: flags.milestone } : {}),
      ...(flags.global === true ? { global: true } : {}),
    };
    if (cmd === 'amend') {
      if (str(flags.default) && old.kind !== 'assumption') throw new Error(`amend --default: ${old.id} is not an assumption (A-NN)`);
      if (Object.keys(edits).length === 0 && !str(flags.source)) throw new Error('amend D-NN needs at least one of --question --answer --default --phases --global --milestone --source');
      const next = { ...old, ...edits, ...(str(flags.source) ? { source: flags.source } : {}), amended_ts: ts };
      const errs = validate([...records.filter((r) => r.id !== next.id), next]).filter((m) => m.startsWith(next.id + ':'));
      if (errs.length) { out({ pass: false, errors: errs }); return 1; }
      put(db, next);
      out(next);
      return 0;
    }
    if (old.status === RETIRED[old.kind]) throw new Error(`${old.id} is already ${old.status}`);
    if (!str(flags.answer) || !str(flags.source)) throw new Error('supersede D-NN|A-NN --answer A --source S');
    const rec = { ...old, ...edits, kind: 'decision', id: nextId(records, 'decision'), ts, source: flags.source, status: 'active', supersedes: old.id };
    ['superseded_by', 'amended_ts', 'resolved_by', 'answered_ts', 'default', 'options', 'reversibility'].forEach((k) => delete rec[k]);
    const errs = validate([...records, rec]).filter((m) => m.startsWith(rec.id + ':'));
    if (errs.length) { out({ pass: false, errors: errs }); return 1; }
    put(db, rec);
    put(db, old.kind === 'decision'
      ? { ...old, status: 'superseded', superseded_by: rec.id }
      : { ...old, status: 'overridden', answer: rec.answer, answered_ts: ts, resolved_by: rec.id });
    out({ id: rec.id, supersedes: old.id });
    return 0;
  }
  if (cmd === 'gate') {
    if (!str(flags.phase) || !PHASE_RE.test(flags.phase)) throw new Error('gate --phase N (a phase number such as 3 or 3.1)');
    const phase = String(flags.phase);
    const park = forPhase(records, flags.phase)
      .filter((r) => r.kind === 'assumption' && r.status === 'open' && r.reversibility === 'irreversible'
        && !(Array.isArray(r.validates) && r.validates.includes(phase)))
      .map((r) => r.id);
    const ids = new Map(records.map((r) => [r.id, r.question]));
    out({ phase: String(flags.phase), park: park.length > 0, ids: park, questions: park.map((id) => `${id} ${ids.get(id)}`) });
    return park.length > 0 ? 2 : 0;
  }
  if (cmd === 'check-plan') {
    if (!flags.phase || pos.length === 0) throw new Error('check-plan --phase N <PLAN.md>...');
    const res = checkPlan(records, flags.phase, pos.map((p) => fs.readFileSync(p, 'utf8')));
    out(!res.pass && res.missing.length > 0 && pos.length === 1 ? { ...res, hint: 'missing ids are judged over the plans you pass: another plan of the phase may cite them, so pass every *-PLAN.md of the phase in one call' } : res);
    return res.pass ? 0 : 1;
  }
  if (cmd === 'reworks') {
    out(records.filter((r) => r.kind === 'rework' && r.status === 'open'));
    return 0;
  }
  if (cmd === 'close') {
    const r = records.find((x) => x.id === pos[0] && x.kind === 'rework');
    if (!r || !['done', 'accepted'].includes(flags.status)) throw new Error('close R-NN --status done|accepted');
    put(db, { ...r, status: flags.status, closed_ts: new Date().toISOString() });
    out({ id: r.id, status: flags.status });
    return 0;
  }
  if (cmd === 'digest') {
    const d = digest(records);
    if (flags.mark === true || flags['mark-only'] === true) {
      const ts = new Date().toISOString();
      d.open.forEach((r) => put(db, { ...r, notified_ts: ts }));
    }
    if (flags['mark-only'] !== true) out(d.text);
    return 0;
  }
  if (cmd === 'render') {
    out({ written: writeView(db, process.cwd(), flags.out) });
    return 0;
  }
  process.stderr.write(USAGE);
  return 64;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`decisions: ${e.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { ownerTitle, parseLedger, put, writeView, load, validate, answer, checkPlan, digest, render, forPhase, nextId, ID_SUFFIX, detectPhaseState, main };
