const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const { parseLedger, load, validate, answer, checkPlan, digest, nextId } = require('./decisions.js');
const store = require('./state-store.js');

const TOOL = path.join(__dirname, 'decisions.js');
const TOOLS = path.join(__dirname, 'gsd-tools.js');
const FIX = path.join(__dirname, '..', '..', 'tests', 'fixtures', 'decisions');
const LEDGER = path.join(FIX, 'DECISIONS.jsonl');
const read = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');
const fixtureRecords = () => parseLedger(read('DECISIONS.jsonl')).records;

// A git repo whose store holds the ledger text, imported by `state migrate` (the only reader of DECISIONS.jsonl).
function project(ledgerText = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-decisions-'));
  fs.mkdirSync(path.join(dir, '.planning'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  if (ledgerText !== '') {
    fs.writeFileSync(path.join(dir, '.planning', 'DECISIONS.jsonl'), ledgerText);
    execFileSync('node', [TOOLS, 'state', 'migrate'], { cwd: dir });
  }
  return dir;
}
const fixtureProject = () => project(fs.readFileSync(LEDGER, 'utf8'));
const cli = (dir, ...args) => spawnSync('node', [TOOL, ...args, '--cwd', dir], { encoding: 'utf8' });
const cliOk = (dir, ...args) => { const r = cli(dir, ...args); assert.strictEqual(r.status, 0, r.stderr + r.stdout); return r.stdout; };
function withDb(dir, fn) {
  const db = store.openStore(dir);
  try { return fn(db); } finally { db.close(); }
}
const rows = (dir) => withDb(dir, load);
const viewOf = (dir) => fs.readFileSync(path.join(dir, '.planning', 'DECISIONS.md'), 'utf8');
const NEW = /^[DAR]-[a-z]\d[a-z0-9]{4}$/;

describe('decisions survive a lost store', () => {
  test('add, delete the db, migrate: the row is back from the dump; no DECISIONS.jsonl is written', () => {
    const dir = project();
    execFileSync('node', [TOOLS, 'state', 'migrate'], { cwd: dir });
    cliOk(dir, 'add', '--kind', 'decision', '--source', 'owner', '--prd', 'p', '--question', 'Q one?', '--answer', 'yes', '--global');
    assert.strictEqual(fs.existsSync(path.join(dir, '.planning', 'DECISIONS.jsonl')), false);
    assert.match(fs.readFileSync(path.join(dir, '.planning', 'state', 'decisions.jsonl'), 'utf8'), /Q one\?/);
    const db = store.resolveStorePath(dir);
    ['', '-wal', '-shm'].forEach((suffix) => fs.rmSync(db + suffix, { force: true }));
    execFileSync('node', [TOOLS, 'state', 'migrate'], { cwd: dir });
    assert.deepStrictEqual(rows(dir).map((r) => r.question), ['Q one?']);
  });
});

describe('decisions ledger format', () => {
  test('the fixture ledger validates, including --mapped', () => {
    const { records, errors } = parseLedger(read('DECISIONS.jsonl'));
    assert.deepStrictEqual(errors, []);
    assert.strictEqual(records.length, 4);
    assert.deepStrictEqual(validate(records, { mapped: true }), []);
  });

  test('an assumption without default, reversibility or consuming phase is rejected', () => {
    const bad = { id: 'A-09', kind: 'assumption', ts: '2026-11-10T10:00:00Z', source: 'prd:stage1', question: 'q', phases: [], status: 'open' };
    const errors = validate([...fixtureRecords(), bad], { mapped: true });
    assert.ok(errors.some((e) => e.includes('A-09: default is empty')));
    assert.ok(errors.some((e) => e.includes('A-09: reversibility')));
    assert.ok(errors.some((e) => e.includes('A-09: no consuming phase')));
  });

  test('wrong id prefix, bad status and a corrupt line are rejected: validate on rows, parseLedger on text', () => {
    const bad = { id: 'A-07', kind: 'decision', ts: 'x', source: 's', question: 'q', answer: 'a', phases: ['1'], status: 'maybe' };
    const errors = validate([bad]);
    assert.ok(errors.some((e) => e.includes('A-07: id does not match D-NN')));
    assert.ok(errors.some((e) => e.includes('A-07: status "maybe"')));
    assert.ok(errors.some((e) => e.includes('A-07: ts is not an ISO timestamp')));
    assert.ok(parseLedger(`${read('DECISIONS.jsonl')}{not json\n`).errors.some((e) => e.startsWith('line 5:')));
  });

  test('H1: a repeated id with a different ts is a parse error; a same-ts update is a legitimate update', () => {
    const line = (o) => JSON.stringify({ id: 'A-01', kind: 'assumption', ts: '2026-01-01T00:00:00.000Z', ...o }) + '\n';
    assert.match(parseLedger(line({}) + line({ ts: '2026-02-02T00:00:00.000Z' })).errors.join(), /duplicate id A-01/);
    const ok = parseLedger(line({}) + line({ notified_ts: '2026-03-03T00:00:00.000Z' }));
    assert.deepStrictEqual([ok.errors, ok.records.length], [[], 1]);
  });
});

describe('planner must cite decision ids', () => {
  test('good plan cites every id that names phase 12', () => {
    const res = checkPlan(fixtureRecords(), '12', [read('12-01-PLAN.good.md')]);
    assert.deepStrictEqual(res, { pass: true, phase: '12', missing: [], unknown: [], stale: [] });
  });

  test('rows logged from plan-check leftovers are not required citations (A-NN scoped to the phase)', () => {
    const records = [{ id: 'A-09', kind: 'assumption', status: 'open', phases: ['12'], source: 'plan-check', question: 'q?', default: 'd', reversibility: 'cheap' },
      { id: 'A-10', kind: 'assumption', status: 'open', phases: ['12'], source: 'unattended', question: 'q?', default: 'd', reversibility: 'cheap' }];
    assert.deepStrictEqual(checkPlan(records, '12', ['no cites']).missing, ['A-10']);
  });

  test('bad plan fails: missing D-01 and A-01, unknown D-09; exit code 1', () => {
    const r = cli(fixtureProject(), 'check-plan', '--phase', '12', path.join(FIX, '12-01-PLAN.bad.md'));
    assert.strictEqual(r.status, 1);
    const res = JSON.parse(r.stdout);
    assert.deepStrictEqual(res.missing, ['D-01', 'A-01']);
    assert.deepStrictEqual(res.unknown, ['D-09']);
  });

  test('a global decision is listed for the phase but citation is not required', () => {
    const out = cliOk(fixtureProject(), 'list', '--phase', '13');
    assert.match(out, /^D-02 \[all\]/m);
    assert.match(out, /^A-01 \[12,13\]/m);
    assert.doesNotMatch(out, /D-01/);
  });

  test('citing an overridden assumption is stale and names the replacement', () => {
    const dir = fixtureProject();
    const res = withDb(dir, (db) => answer(db, 'A-01', 'Platform fallback cap', { state: { completed: [], inProgress: [] }, ts: '2026-11-11T00:00:00Z' }));
    assert.strictEqual(res.outcome, 'applied');
    const check = checkPlan(rows(dir), '12', [read('12-01-PLAN.good.md')]);
    assert.strictEqual(check.pass, false);
    assert.deepStrictEqual(check.stale, [{ id: 'A-01', use: res.decision }]);
    assert.deepStrictEqual(check.missing, [res.decision]);
  });
});

describe('answers and the late-answer rule', () => {
  const ts = '2026-11-11T00:00:00Z';
  const answerIn = (dir, value, state, extra = {}) => withDb(dir, (db) => answer(db, 'A-01', value, { state, ts, ...extra }));

  test('answer equal to the default confirms, no decision or rework written', () => {
    const dir = fixtureProject();
    const res = answerIn(dir, 'refuse the withdrawal (no implicit cap) ', { completed: ['12'], inProgress: [] });
    assert.strictEqual(res.outcome, 'confirmed');
    const records = rows(dir);
    assert.strictEqual(records.find((r) => r.id === 'A-01').status, 'confirmed');
    assert.strictEqual(records.filter((r) => r.kind === 'rework').length, 0);
    assert.deepStrictEqual(validate(records, { mapped: true }), []);
  });

  test('different answer while the consumer is being planned -> replan', () => {
    const res = answerIn(fixtureProject(), 'Platform fallback cap', { completed: [], inProgress: ['12'] });
    assert.strictEqual(res.outcome, 'replan');
    assert.deepStrictEqual(res.phases, ['12']);
  });

  test('different answer after a consumer completed -> rework ticket for the built phases only', () => {
    const dir = fixtureProject();
    const res = answerIn(dir, 'Platform fallback cap', { completed: ['12'], inProgress: ['13'] });
    assert.strictEqual(res.outcome, 'rework');
    assert.deepStrictEqual(res.phases, ['12']);
    assert.deepStrictEqual(res.replan, ['13']);
    const records = rows(dir);
    const r = records.find((x) => x.id === res.rework);
    assert.strictEqual(r.status, 'open');
    assert.match(r.decision, NEW);
    assert.strictEqual(records.find((x) => x.id === 'A-01').resolved_by, r.decision);
    assert.deepStrictEqual(validate(records, { mapped: true }), []);
  });

  test('--accept-as-built records an accepted ticket instead of rework', () => {
    const dir = fixtureProject();
    const out = cliOk(dir, 'answer', 'A-01', '--value', 'Platform fallback cap', '--completed', '12,13', '--accept-as-built');
    assert.strictEqual(JSON.parse(out).outcome, 'accepted-as-built');
    assert.strictEqual(rows(dir).find((r) => r.kind === 'rework').status, 'accepted');
  });

  test('phase state is read from disk when no flag is given', () => {
    const dir = fixtureProject();
    fs.mkdirSync(path.join(dir, '.planning', 'phases', '12-cap'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.planning', 'phases', '12-cap', '12-VERIFICATION.md'), '');
    assert.strictEqual(JSON.parse(cliOk(dir, 'answer', 'A-01', '--value', 'Platform fallback cap')).outcome, 'rework');
  });

  test('reworks lists open tickets; close marks one done', () => {
    const dir = fixtureProject();
    const { rework } = answerIn(dir, 'Platform fallback cap', { completed: ['12'], inProgress: [] });
    assert.deepStrictEqual(JSON.parse(cliOk(dir, 'reworks')).map((r) => r.id), [rework]);
    cliOk(dir, 'close', rework, '--status', 'done');
    assert.deepStrictEqual(JSON.parse(cliOk(dir, 'reworks')), []);
  });

  test('answering twice is refused', () => {
    const dir = fixtureProject();
    withDb(dir, (db) => answer(db, 'A-01', 'x', { ts }));
    assert.throws(() => withDb(dir, (db) => answer(db, 'A-01', 'y', { ts })), /already overridden/);
  });
});

describe('non-blocking queue', () => {
  test('gate parks only a phase consuming an open irreversible assumption (exit 2)', () => {
    const dir = fixtureProject();
    const park = cli(dir, 'gate', '--phase', '14');
    assert.strictEqual(park.status, 2);
    assert.deepStrictEqual(JSON.parse(park.stdout).ids, ['A-02']);
    assert.strictEqual(cli(dir, 'gate', '--phase', '12').status, 0);
  });

  test('digest lists open questions once: --mark suppresses the repeat', () => {
    const dir = fixtureProject();
    const first = cliOk(dir, 'digest', '--mark');
    assert.match(first, /2 open question/);
    assert.match(first, /A-01 \[phase 12,13, costly\]/);
    assert.match(first, /default: Keep them/);
    assert.strictEqual(digest(rows(dir)).text, '');
  });

  test('add assigns the next id and refuses an invalid record without writing', () => {
    const dir = fixtureProject();
    const ok = cliOk(dir, 'add', '--kind', 'assumption', '--source', 'prd:stage1', '--question', 'q', '--default', 'd', '--reversibility', 'cheap', '--phases', '12');
    assert.match(JSON.parse(ok).id, NEW);
    const bad = cli(dir, 'add', '--kind', 'assumption', '--source', 'prd:stage1', '--question', 'q', '--default', 'd', '--reversibility', 'maybe');
    assert.strictEqual(bad.status, 1);
    assert.strictEqual(rows(dir).length, 5);
  });

  test('add accepts a lettered phase id and list --phase returns it', () => {
    const dir = fixtureProject();
    cliOk(dir, 'add', '--kind', 'assumption', '--source', 's', '--question', 'lettered q', '--default', 'd', '--reversibility', 'cheap', '--phases', '406a');
    assert.match(cliOk(dir, 'list', '--phase', '406a'), /lettered q/);
  });

  test('every mutating command rewrites DECISIONS.md from the store; render writes it on demand', () => {
    const dir = fixtureProject();
    assert.strictEqual(fs.existsSync(path.join(dir, '.planning', 'DECISIONS.md')), false);
    const fresh = JSON.parse(cliOk(dir, 'add', '--kind', 'decision', '--source', 's', '--question', 'fresh q', '--answer', 'a', '--phases', '12')).id;
    const md = viewOf(dir);
    assert.ok(md.startsWith('<!-- generated by gsd-tools'));
    assert.match(md, /\| D-01 \| 12 \|/);
    assert.match(md, new RegExp(`\\| ${fresh} \\| 12 \\| fresh q`));
    assert.match(md, /\| A-02 \| 14 \|.*\| irreversible \| open \|/);
    fs.rmSync(path.join(dir, '.planning', 'DECISIONS.md'));
    cliOk(dir, 'render');
    assert.match(viewOf(dir), /\| D-01 \| 12 \|/);
  });
});

describe('owner title (agnostic-M-06 6.5)', () => {
  const projectWith = (title) => {
    const dir = project();
    if (title !== undefined) fs.writeFileSync(path.join(dir, '.planning', 'config.json'), JSON.stringify({ project: { slug: 'demo', owner_title: title } }));
    return dir;
  };
  const renderIn = (dir) => {
    cliOk(dir, 'add', '--kind', 'assumption', '--source', 's', '--question', 'q', '--default', 'd', '--reversibility', 'cheap', '--phases', '1');
    return viewOf(dir);
  };

  test('render names the owner_title from the profile, and "owner" when there is none', () => {
    assert.match(renderIn(projectWith('Founder')), /question queued for the Founder\)/);
    assert.match(renderIn(projectWith(undefined)), /question queued for the owner\)/);
  });

  test('answer records source owner-answer', () => {
    const dir = projectWith(undefined);
    const a = JSON.parse(cliOk(dir, 'add', '--kind', 'assumption', '--source', 's', '--question', 'q', '--default', 'd', '--reversibility', 'cheap', '--phases', '1')).id;
    withDb(dir, (db) => answer(db, a, 'something else'));
    assert.ok(rows(dir).some((r) => r.kind === 'decision' && r.source === 'owner-answer'));
  });
});

describe('ids come from the store inside the writing transaction', () => {
  test('6 concurrent decision adds give six distinct new-shape ids, all in DECISIONS.md', async () => {
    const dir = project();
    const { spawn } = require('child_process');
    const add = (i) => new Promise((res) => {
      const p = spawn('node', [TOOL, 'add', '--cwd', dir, '--kind', 'decision', '--source', 's', '--question', `q${i}`, '--answer', 'a', '--phases', '1']);
      let out = '';
      p.stdout.on('data', (d) => { out += d; });
      p.on('close', (code) => res({ code, out }));
    });
    const results = await Promise.all([1, 2, 3, 4, 5, 6].map(add));
    assert.deepStrictEqual(results.map((r) => r.code), [0, 0, 0, 0, 0, 0]);
    const ids = results.map((r) => JSON.parse(r.out).id);
    assert.strictEqual(new Set(ids).size, 6);
    ids.forEach((id) => assert.match(id, NEW));
    assert.deepStrictEqual(rows(dir).map((r) => r.id).sort(), [...ids].sort());
    ids.forEach((id) => assert.ok(viewOf(dir).includes(`| ${id} |`), id));
  });

  test('one add on an empty ledger gives a new-shape D- id', () => {
    assert.match(JSON.parse(cliOk(project(), 'add', '--kind', 'decision', '--source', 's', '--question', 'q', '--answer', 'a', '--phases', '1')).id, /^D-[a-z]\d[a-z0-9]{4}$/);
  });

  test('L1/L2: digest --mark-only marks without printing; empty answer is refused', () => {
    const dir = fixtureProject();
    assert.strictEqual(cliOk(dir, 'digest', '--mark-only'), '');
    assert.strictEqual(digest(rows(dir)).text, '');
    const bad = cli(dir, 'answer', 'A-02', '--value', '');
    assert.strictEqual(bad.status, 1);
    assert.match(bad.stderr, /empty answer/);
  });

  test('an answer for an unknown id is refused and leaves the ledger unchanged', () => {
    const dir = fixtureProject();
    const before = JSON.stringify(rows(dir));
    assert.strictEqual(cli(dir, 'answer', 'A-99', '--value', 'x').status, 1);
    assert.strictEqual(JSON.stringify(rows(dir)), before);
  });

  test('worktree sharing: a decision added in worktree B is listed in the main checkout', () => {
    const dir = project();
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: dir });
    const wt = path.join(dir, '..', `${path.basename(dir)}-wt`);
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'wt', wt], { cwd: dir });
    cliOk(wt, 'add', '--kind', 'decision', '--source', 's', '--question', 'from worktree', '--answer', 'a', '--phases', '1');
    assert.match(cliOk(dir, 'list'), /from worktree/);
  });

  test('state migrate imports the legacy ledger once; an amend survives a second migrate; a corrupt legacy line refuses when no dump exists', () => {
    const dir = fixtureProject();
    cliOk(dir, 'amend', 'D-01', '--answer', 'amended');
    execFileSync('node', [TOOLS, 'state', 'migrate'], { cwd: dir });
    assert.strictEqual(rows(dir).find((r) => r.id === 'D-01').answer, 'amended');
    fs.rmSync(path.join(dir, '.planning', 'state'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.planning', 'DECISIONS.jsonl'), '{not json\n');
    const refused = spawnSync('node', [TOOLS, 'state', 'migrate'], { cwd: dir, encoding: 'utf8' });
    assert.strictEqual(refused.status, 1);
    assert.match(refused.stdout, /DECISIONS\.jsonl/);
  });
});

describe('milestone-scoped mapped check and validates role', () => {
  const rec = (o) => JSON.stringify({ id: 'A-01', kind: 'assumption', ts: '2026-01-01T00:00:00.000Z', source: 's', question: 'q', default: 'd', reversibility: 'irreversible', phases: [], status: 'open', ...o }) + '\n';

  test('validate --mapped --milestone ignores records of other or no milestone', () => {
    const dir = project(rec({ id: 'A-01' }) + rec({ id: 'A-02', milestone: 'v2' }) + rec({ id: 'A-03', milestone: 'v1', phases: ['1'] }));
    assert.strictEqual(cli(dir, 'validate', '--mapped').status, 1);
    assert.strictEqual(cli(dir, 'validate', '--mapped', '--milestone', 'v1').status, 0);
    const bad = cli(dir, 'validate', '--mapped', '--milestone', 'v2');
    assert.strictEqual(bad.status, 1);
    assert.match(bad.stdout, /A-02: no consuming phase/);
    assert.doesNotMatch(bad.stdout, /A-01/);
  });

  test('map --milestone tags the record so the scoped check covers it', () => {
    const dir = project(rec({}));
    assert.strictEqual(cli(dir, 'map', 'A-01', '--phases', '', '--milestone', 'v3').status, 0);
    assert.strictEqual(rows(dir)[0].milestone, 'v3');
    assert.strictEqual(cli(dir, 'validate', '--mapped', '--milestone', 'v3').status, 1);
  });

  test('gate: an irreversible assumption a phase validates does not park it, other phases still park', () => {
    const dir = project(rec({ phases: ['1', '2'] }));
    assert.strictEqual(cli(dir, 'gate', '--phase', '1').status, 2);
    assert.strictEqual(cli(dir, 'map', 'A-01', '--phases', '1,2', '--validates', '1').status, 0);
    assert.strictEqual(cli(dir, 'gate', '--phase', '1').status, 0);
    assert.strictEqual(cli(dir, 'gate', '--phase', '2').status, 2);
  });

  test('validates outside phases is refused', () => {
    const dir = project(rec({ phases: ['1'] }));
    assert.strictEqual(cli(dir, 'map', 'A-01', '--phases', '1', '--validates', '3').status, 1);
    assert.match(validate([JSON.parse(rec({ phases: ['1'], validates: ['3'] }))]).join(), /validates must be a subset/);
  });
});

describe('decisions CLI strictness, amend/supersede, gate and check-plan output', () => {
  const addDecision = (dir) => JSON.parse(cliOk(dir, 'add', '--kind', 'decision', '--source', 'owner-answer', '--question', 'q', '--answer', 'a', '--phases', '3'));
  const addAssumption = (dir) => JSON.parse(cliOk(dir, 'add', '--kind', 'assumption', '--source', 'milestone-review', '--question', 'q', '--default', 'x', '--reversibility', 'cheap', '--phases', '3'));

  test('unknown flags exit non-zero and name the accepted ones (--phase is not --phases); --file is gone', () => {
    const dir = project();
    const r = cli(dir, 'add', '--kind', 'decision', '--source', 'owner-answer', '--question', 'q', '--answer', 'a', '--phase', '3');
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stderr, /unknown flag\(s\) for add: --phase/);
    assert.match(r.stderr, /--phases/);
    assert.deepStrictEqual(rows(dir), []);
    assert.match(cli(dir, 'list', '--file', 'x').stderr, /unknown flag\(s\) for list: --file/);
  });

  test('amend rewrites a D- row in place; supersede adds a new binding row and retires the old one', () => {
    const dir = project();
    const d = addDecision(dir);
    assert.strictEqual(cli(dir, 'amend', d.id, '--answer', 'b').status, 0);
    assert.strictEqual(rows(dir).find((r) => r.id === d.id).answer, 'b');
    assert.match(viewOf(dir), new RegExp(`\\| ${d.id} \\| 3 \\| q \\| b \\|`));
    assert.notStrictEqual(cli(dir, 'amend', d.id).status, 0);
    const s = cli(dir, 'supersede', d.id, '--answer', 'c', '--source', 'opus-ruling');
    assert.strictEqual(s.status, 0, s.stderr);
    const records = rows(dir);
    const next = JSON.parse(s.stdout).id;
    assert.strictEqual(records.find((r) => r.id === d.id).status, 'superseded');
    assert.strictEqual(records.find((r) => r.id === d.id).superseded_by, next);
    assert.strictEqual(records.find((r) => r.id === next).answer, 'c');
    assert.deepStrictEqual(validate(records), []);
    assert.notStrictEqual(cli(dir, 'supersede', d.id, '--answer', 'x', '--source', 'y').status, 0);
  });

  test('amend --default rewrites an assumption default and is refused on a decision', () => {
    const dir = project();
    const a = addAssumption(dir);
    assert.strictEqual(cli(dir, 'amend', a.id, '--default', 'y').status, 0);
    assert.strictEqual(rows(dir).find((r) => r.id === a.id).default, 'y');
    assert.deepStrictEqual(validate(rows(dir)), []);
    const refused = cli(dir, 'amend', addDecision(dir).id, '--default', 'z');
    assert.notStrictEqual(refused.status, 0);
    assert.match(refused.stderr, /is not an assumption/);
  });

  test('an A- row amends in place and supersedes into a D- row that overrides it', () => {
    const dir = project();
    const a = addAssumption(dir);
    assert.strictEqual(cli(dir, 'amend', a.id, '--question', 'q2').status, 0);
    assert.strictEqual(rows(dir).find((r) => r.id === a.id).question, 'q2');
    assert.match(viewOf(dir), new RegExp(`\\| ${a.id} \\| 3 \\| q2 \\|`));
    const s = cli(dir, 'supersede', a.id, '--answer', 'y', '--source', 'opus-ruling');
    assert.strictEqual(s.status, 0, s.stderr);
    const records = rows(dir);
    const next = records.find((r) => r.id === JSON.parse(s.stdout).id);
    assert.strictEqual(next.kind, 'decision');
    assert.strictEqual(records.find((r) => r.id === a.id).resolved_by, next.id);
    assert.deepStrictEqual(validate(records), []);
    assert.notStrictEqual(cli(dir, 'supersede', a.id, '--answer', 'z', '--source', 'y').status, 0);
  });

  test('gate without --phase is an error, not phase "undefined"', () => {
    const dir = project();
    const r = cli(dir, 'gate');
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /gate --phase N/);
    assert.strictEqual(cli(dir, 'gate', '--phase', '3').status, 0);
  });

  test('check-plan reports only phase-scoped rows: unscoped open assumptions are not listed', () => {
    const dir = project();
    for (let i = 0; i < 8; i++) cliOk(dir, 'add', '--kind', 'assumption', '--source', 'unattended', '--question', `q${i}`, '--default', 'd', '--reversibility', 'cheap');
    const plan = path.join(dir, 'P.md');
    fs.writeFileSync(plan, 'x');
    const out = JSON.parse(cli(dir, 'check-plan', '--phase', '3', plan).stdout);
    assert.deepStrictEqual(Object.keys(out).sort(), ['missing', 'pass', 'phase', 'stale', 'unknown']);
  });

  test('check-plan is phase-wide: a single plan fails on ids its sibling cites (with a hint), all plans together pass', () => {
    const dir = project();
    const d1 = addDecision(dir);
    const d2 = addDecision(dir);
    const p1 = path.join(dir, '03-01-PLAN.md');
    const p2 = path.join(dir, '03-02-PLAN.md');
    fs.writeFileSync(p1, `cites ${d1.id}`);
    fs.writeFileSync(p2, `cites ${d2.id}`);
    const one = cli(dir, 'check-plan', '--phase', '3', p1);
    assert.strictEqual(one.status, 1);
    const oneOut = JSON.parse(one.stdout);
    assert.deepStrictEqual(oneOut.missing, [d2.id]);
    assert.match(oneOut.hint, /every \*-PLAN\.md of the phase/);
    const both = cli(dir, 'check-plan', '--phase', '3', p1, p2);
    assert.strictEqual(both.status, 0);
    assert.strictEqual('hint' in JSON.parse(both.stdout), false);
  });

  test('--cwd runs a command against that project directory', () => {
    const dir = project();
    const r = spawnSync('node', [TOOL, 'add', '--cwd', dir, '--kind', 'assumption', '--source', 'plan-check', '--question', 'q', '--default', 'd', '--reversibility', 'cheap', '--phases', '2'], { encoding: 'utf8', cwd: os.tmpdir() });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(rows(dir).length, 1);
  });

  test('usage shows the positional plan files of check-plan and the flags of each command', () => {
    const r = spawnSync('node', [TOOL, 'nonsense'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 64);
    assert.match(r.stderr, /check-plan .*<PLAN\.md>\.\.\./);
    assert.match(r.stderr, /add .*\[--phases\]/);
    assert.match(r.stderr, /gate \[--phase\]/);
    assert.match(r.stderr, /supersede/);
    assert.doesNotMatch(r.stderr, /repair|--file/);
  });
});

describe('random ids: six-character suffix, numbered ids stay valid', () => {
  const ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';
  // rand(n) yields the next scripted character as its index in the alphabet of that position (letter 26, digit 10, alnum 36).
  const scripted = (...ids) => {
    const chars = [...ids.join('')];
    return (n) => {
      const c = chars.shift();
      const alphabet = n === 26 ? ALNUM.slice(0, 26) : n === 10 ? ALNUM.slice(26) : ALNUM;
      return alphabet.indexOf(c);
    };
  };
  const decisionLine = (id, phases, extra = {}) => JSON.stringify({ id, kind: 'decision', ts: '2026-01-01T00:00:00.000Z', source: 's', question: 'q', answer: 'a', phases, status: 'active', ...extra }) + '\n';

  test('add gives D- and A- ids of the new shape, and two decision adds differ', () => {
    const dir = project();
    const add = (...args) => JSON.parse(cliOk(dir, 'add', ...args)).id;
    const d1 = add('--kind', 'decision', '--source', 's', '--question', 'q', '--answer', 'a', '--phases', '3');
    const d2 = add('--kind', 'decision', '--source', 's', '--question', 'q', '--answer', 'a', '--phases', '3');
    const a1 = add('--kind', 'assumption', '--source', 's', '--question', 'q', '--default', 'd', '--reversibility', 'cheap', '--phases', '3');
    assert.match(d1, NEW);
    assert.match(d2, NEW);
    assert.notStrictEqual(d1, d2);
    assert.match(a1, /^A-[a-z]\d[a-z0-9]{4}$/);
  });

  test('an existing numbered ledger stays valid and its ids are still listed', () => {
    const dir = fixtureProject();
    const numbered = fixtureRecords().map((r) => r.id);
    assert.ok(numbered.some((id) => /^[DA]-\d+$/.test(id)));
    assert.deepStrictEqual(validate(rows(dir), { mapped: true }), []);
    const listed = cliOk(dir, 'list');
    numbered.forEach((id) => assert.ok(listed.includes(id), id));
  });

  test('a suffix that already exists locally is redrawn before the id is returned', () => {
    assert.strictEqual(nextId([{ id: 'D-a1aaaa', kind: 'decision' }], 'decision', scripted('a1aaaa', 'b2bbbb')), 'D-b2bbbb');
    assert.match(nextId([], 'decision'), NEW);
  });

  test('answer that issues an R- rework id gives it the new shape', () => {
    const res = withDb(fixtureProject(), (db) => answer(db, 'A-01', 'Platform fallback cap', {
      state: { completed: ['12'], inProgress: ['13'] }, ts: '2026-11-11T00:00:00Z',
    }));
    assert.strictEqual(res.outcome, 'rework');
    assert.match(res.rework, NEW);
    assert.match(res.decision, NEW);
  });

  test('a plan citing a numbered and a new-shape id passes; citing only the numbered one names the new id as missing', () => {
    const dir = project(decisionLine('D-01', ['3']) + decisionLine('D-k3f9xq', ['3']));
    assert.deepStrictEqual(validate(rows(dir), { mapped: true }), []);
    const both = path.join(dir, '03-01-PLAN.md');
    fs.writeFileSync(both, 'cites D-01 and D-k3f9xq');
    assert.strictEqual(cli(dir, 'check-plan', '--phase', '3', both).status, 0);
    const only = path.join(dir, '03-02-PLAN.md');
    fs.writeFileSync(only, 'cites D-01');
    assert.deepStrictEqual(JSON.parse(cli(dir, 'check-plan', '--phase', '3', only).stdout).missing, ['D-k3f9xq']);
  });

  test('list and gate take the new-shape ids; an open irreversible A- of the phase still parks it (exit 2)', () => {
    const decisions = decisionLine('D-01', ['3']) + decisionLine('D-k3f9xq', ['3']);
    const dir = project(decisions);
    const listed = cliOk(dir, 'list', '--phase', '3');
    assert.ok(listed.includes('D-01') && listed.includes('D-k3f9xq'));
    assert.strictEqual(cli(dir, 'gate', '--phase', '3').status, 0);
    const parked = project(decisions + JSON.stringify({ id: 'A-x9yyyy', kind: 'assumption', ts: '2026-01-01T00:00:00.000Z', source: 's', question: 'q', default: 'd', reversibility: 'irreversible', phases: ['3'], status: 'open' }) + '\n');
    assert.strictEqual(cli(parked, 'gate', '--phase', '3').status, 2);
  });

  test('plan text that only starts like an id is not a citation; a new-shape lookalike is unknown', () => {
    assert.deepStrictEqual(checkPlan([], '3', ['A-series and D-latest']).unknown, []);
    assert.deepStrictEqual(checkPlan([], '3', ['A-a1bbbb']).unknown, ['A-a1bbbb']);
  });
});
