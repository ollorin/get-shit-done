const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawn, spawnSync } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')

const TOOLS = path.resolve(__dirname, '../../get-shit-done/bin/gsd-tools.js')
let root

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' })

before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-state-cli-')) })
after(() => fs.rmSync(root, { recursive: true, force: true }))

function makeRepo(name) {
  const dir = path.join(root, name)
  fs.mkdirSync(dir)
  git(dir, 'init', '-q')
  git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')
  return dir
}

// STATE.md fixture: the fields the commands read, a list section and a metrics table.
function stateText({ plan = '1 of 3', phase = '07 of 08 (Alpha)', status = 'Ready to plan', progress = '[░░░░░░░░░░] 0%' } = {}) {
  return [
    '# Project State', '',
    '## Current Position', '',
    `Phase: ${phase}`, `Plan: ${plan}`, `Status: ${status}`, `Last activity: 2026-12-17`, `Progress: ${progress}`, '',
    '## Session Continuity', '',
    'Last session: 2026-12-01', 'Last Date: 2026-12-01', 'Stopped At: nothing', 'Resume File: None', '',
    '## Decisions', '',
    'None yet.', '',
    '## Blockers', '',
    'None', '',
    '## Performance Metrics', '',
    'Total plans completed: 0', '',
    '| Plan | Duration | Tasks | Files |', '|------|----------|-------|-------|', '',
  ].join('\n')
}

// Phase 07 holds `plans` PLAN files and the first `summaries` of them get a SUMMARY.
function writePhase(dir, { plans = 3, summaries = 1, name = '07-alpha' } = {}) {
  const phaseDir = path.join(dir, '.planning', 'phases', name)
  fs.mkdirSync(phaseDir, { recursive: true })
  for (let i = 1; i <= plans; i += 1) {
    const stem = `${name.slice(0, 2)}-0${i}`
    fs.writeFileSync(path.join(phaseDir, `${stem}-PLAN.md`), '---\nwave: 1\n---\n# plan\n')
    if (i <= summaries) fs.writeFileSync(path.join(phaseDir, `${stem}-SUMMARY.md`), '# done\n')
  }
}

function project(name, { state = stateText(), phase } = {}) {
  const dir = makeRepo(name)
  fs.mkdirSync(path.join(dir, '.planning'))
  fs.writeFileSync(path.join(dir, '.planning', 'STATE.md'), state)
  if (phase) writePhase(dir, phase)
  return dir
}

function run(dir, ...args) {
  const r = spawnSync(process.execPath, [TOOLS, ...args], { cwd: dir, encoding: 'utf-8' })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: parseJson(r.stdout) }
}

function parseJson(text) {
  try { return JSON.parse(text) } catch { return null }
}

const runAsync = (dir, ...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [TOOLS, ...args], { cwd: dir })
  let stdout = ''
  child.stdout.on('data', (d) => { stdout += d })
  child.on('close', (status) => resolve({ status, stdout, json: parseJson(stdout) }))
})

const migrate = (dir) => run(dir, 'state', 'migrate')
const stateFile = (dir) => fs.readFileSync(path.join(dir, '.planning', 'STATE.md'), 'utf-8')
const field = (dir, name) => run(dir, 'state', 'get', name).json[name]

test('patch writes the store and re-renders STATE.md; unknown fields are reported as failed', () => {
  const dir = project('patch')
  migrate(dir)
  assert.equal(field(dir, 'Status'), 'Ready to plan')
  const r = run(dir, 'state', 'patch', '--Status', 'executing', '--Bogus', 'x')
  assert.equal(r.status, 0)
  assert.deepEqual(r.json, { updated: ['Status'], failed: ['Bogus'] })
  assert.equal(field(dir, 'Status'), 'executing')
  assert.match(stateFile(dir), /^Status: executing$/m)
})

test('two concurrent state update processes both land in the store and in STATE.md', async () => {
  const dir = project('concurrent')
  migrate(dir)
  const [a, b] = await Promise.all([
    runAsync(dir, 'state', 'update', 'Status', 'executing'),
    runAsync(dir, 'state', 'update', 'Last activity', '2026-12-18'),
  ])
  assert.equal(a.status, 0)
  assert.equal(b.status, 0)
  assert.equal(field(dir, 'Status'), 'executing')
  assert.equal(field(dir, 'Last activity'), '2026-12-18')
  assert.match(stateFile(dir), /^Status: executing$/m)
  assert.match(stateFile(dir), /^Last activity: 2026-12-18$/m)
})

test('a write on an unmigrated project exits 1 naming state migrate and leaves STATE.md unchanged', () => {
  const dir = project('unmigrated')
  const before = stateFile(dir)
  const r = run(dir, 'state', 'update', 'Status', 'x')
  assert.equal(r.status, 1)
  assert.match(r.json.hint, /gsd-tools state migrate/)
  assert.equal(stateFile(dir), before)
  assert.equal(migrate(dir).status, 0)
  assert.equal(run(dir, 'state', 'update', 'Status', 'x').status, 0)
})

test('outside a git repo a write exits 1 naming NOT_A_GIT_REPO, and state load still answers from the file', () => {
  const dir = path.join(root, 'no-git')
  fs.mkdirSync(path.join(dir, '.planning'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.planning', 'STATE.md'), stateText())
  const w = run(dir, 'state', 'update', 'Status', 'x')
  assert.equal(w.status, 1)
  assert.match(w.json.error, /NOT_A_GIT_REPO/)
  assert.equal(run(dir, 'state', 'load').json.state_raw, stateText())
})

test('state get answers the rendered text, a field, a section, or main\'s error', () => {
  const dir = project('get')
  migrate(dir)
  const content = run(dir, 'state', 'get').json.content
  assert.match(content, /^<!-- generated by gsd-tools state render/)
  assert.match(content, /^Status: Ready to plan$/m)
  assert.deepEqual(run(dir, 'state', 'get', 'Blockers').json, { Blockers: 'None' })
  const missing = run(dir, 'state', 'get', 'Nope')
  assert.equal(missing.status, 0)
  assert.match(missing.json.error, /not found/)
})

test('record-session updates the session fields; a state with none answers recorded:false', () => {
  const dir = project('session')
  migrate(dir)
  const r = run(dir, 'state', 'record-session', '--stopped-at', 'Phase 7 paused', '--resume-file', 'x.md')
  assert.equal(r.status, 0)
  assert.deepEqual(r.json.updated, ['Last session', 'Last Date', 'Stopped At', 'Resume File'])
  assert.equal(field(dir, 'Stopped At'), 'Phase 7 paused')
  assert.equal(field(dir, 'Resume File'), 'x.md')

  const bare = project('session-bare', { state: '# State\n\n## Current Position\n\nStatus: x\n' })
  migrate(bare)
  assert.deepEqual(run(bare, 'state', 'record-session', '--stopped-at', 'y').json, { recorded: false, reason: 'No session fields found in STATE.md' })
})

test('add-decision: an unknown --phase exits 1 with items unchanged; a known phase renders the item', () => {
  const dir = project('decision', { phase: { plans: 1, summaries: 0 } })
  migrate(dir)
  const before = stateFile(dir)
  const unknown = run(dir, 'state', 'add-decision', '--phase', '99', '--summary', 'nope')
  assert.equal(unknown.status, 1)
  assert.equal(stateFile(dir), before)
  const ok = run(dir, 'state', 'add-decision', '--phase', '07', '--summary', 'Use kv for fields', '--rationale', 'simple')
  assert.equal(ok.status, 0)
  assert.deepEqual(ok.json, { added: true, decision: '- [Phase 07]: Use kv for fields — simple' })
  assert.match(stateFile(dir), /^- \[Phase 07\]: Use kv for fields — simple$/m)
})

test('add-decision reads --summary-file and --rationale-file exactly; a missing file exits 1', () => {
  const dir = project('decision-file', { phase: { plans: 1, summaries: 0 } })
  migrate(dir)
  const text = path.join(dir, '.tmp-text.txt')
  fs.writeFileSync(text, 'Keep $HOME *x* literal\n')
  const ok = run(dir, 'state', 'add-decision', '--phase', '07', '--summary-file', text, '--rationale-file', text)
  assert.equal(ok.status, 0)
  assert.match(stateFile(dir), /\[Phase 07\]: Keep \$HOME \*x\* literal — Keep \$HOME \*x\* literal$/m)
  const missing = run(dir, 'state', 'add-decision', '--phase', '07', '--summary-file', path.join(dir, 'absent.txt'))
  assert.equal(missing.status, 1)
  assert.match(missing.json.error, /cannot read --summary-file/)
})

test('add-blocker and resolve-blocker: an added item renders; resolving by substring removes it and renders None', () => {
  const dir = project('blockers')
  migrate(dir)
  assert.equal(run(dir, 'state', 'add-blocker', '--text', 'API flaky').json.added, true)
  assert.match(stateFile(dir), /^- API flaky$/m)
  assert.deepEqual(run(dir, 'state', 'resolve-blocker', '--text', 'api FLAKY').json, { resolved: true, blocker: 'api FLAKY' })
  assert.doesNotMatch(stateFile(dir), /^- API flaky$/m)
  assert.match(stateFile(dir), /^## Blockers\n\nNone$/m)
})

test('advance-plan mid-phase moves the counter forward from the phase directory', () => {
  const dir = project('advance-mid', { phase: { plans: 3, summaries: 1 } })
  migrate(dir)
  const r = run(dir, 'state', 'advance-plan', '--phase', '07')
  assert.equal(r.status, 0)
  assert.deepEqual(r.json, { advanced: true, previous_plan: 1, current_plan: 2, total_plans: 3 })
  assert.equal(field(dir, 'Status'), 'Ready to execute')
})

test('advance-plan closes the phase only when every plan has a SUMMARY', () => {
  const done = project('advance-done', { phase: { plans: 3, summaries: 3 } })
  migrate(done)
  const closed = run(done, 'state', 'advance-plan', '--phase', '07').json
  assert.deepEqual(closed, { advanced: false, reason: 'last_plan', current_plan: 3, total_plans: 3, status: 'ready_for_verification' })
  assert.equal(field(done, 'Status'), 'Phase complete — ready for verification')

  const open = project('advance-open', { state: stateText({ plan: '3 of 3' }), phase: { plans: 3, summaries: 2 } })
  migrate(open)
  assert.equal(run(open, 'state', 'advance-plan', '--phase', '07').json.advanced, true)
})

test('advance-plan with a counter at last plan and no phase directory changes nothing', () => {
  const dir = project('advance-unverified', { state: stateText({ plan: '3 of 3', phase: '09 of 09 (Gamma)' }) })
  migrate(dir)
  const before = stateFile(dir)
  const r = run(dir, 'state', 'advance-plan')
  assert.equal(r.status, 0)
  assert.equal(r.json.reason, 'unverified_last_plan')
  assert.equal(stateFile(dir), before)
})

test('advance-plan refuses an unparseable Plan line without a change; Plan: Not started advances from disk', () => {
  const bad = project('advance-bad', { state: stateText({ plan: '405-10' }), phase: { plans: 3, summaries: 1 } })
  migrate(bad)
  const before = stateFile(bad)
  const r = run(bad, 'state', 'advance-plan', '--phase', '07')
  assert.equal(r.status, 0)
  assert.equal(r.json.reason, 'unparseable_position')
  assert.match(r.stderr, /cannot parse STATE\.md/)
  assert.equal(stateFile(bad), before)

  const unstarted = project('advance-unstarted', { state: stateText({ plan: 'Not started' }), phase: { plans: 3, summaries: 1 } })
  migrate(unstarted)
  assert.equal(run(unstarted, 'state', 'advance-plan', '--phase', '07').json.current_plan, 2)
})

test('advance-plan inserts a Plan field when STATE.md has none and the phase directory has plans', () => {
  const dir = project('advance-noplan', { state: stateText().replace(/^Plan:.*\n/m, ''), phase: { plans: 3, summaries: 1 } })
  migrate(dir)
  assert.equal(run(dir, 'state', 'advance-plan', '--phase', '07').json.current_plan, 2)
  assert.match(stateFile(dir), /^Phase: 07 of 08 \(Alpha\)\nPlan: 2 of 3 /m)
})

test('a state write records one state_write run event in the same transaction; a refused write records none', () => {
  const dir = project('run-event')
  migrate(dir)
  const events = () => {
    const db = require('../../get-shit-done/bin/state-store.js').openStore(dir)
    try { return db.prepare('SELECT event_type, data FROM run_events').all() } finally { db.close() }
  }
  assert.deepEqual(events(), [])
  run(dir, 'state', 'update', 'Status', 'executing')
  run(dir, 'state', 'update', 'Bogus', 'x')
  const rows = events().map((r) => ({ event_type: r.event_type, ...JSON.parse(r.data) }))
  assert.deepEqual(rows.map(({ timestamp, ...rest }) => rest), [{ event_type: 'state_write', type: 'state_write', command: 'update' }])
})

test('resolving the only blocker renders None when the section has no none-line', () => {
  const state = stateText().replace('## Blockers\n\nNone\n', '## Blockers\n\n- only one\n')
  const dir = project('blockers-none', { state })
  migrate(dir)
  run(dir, 'state', 'resolve-blocker', '--text', 'only one')
  assert.match(stateFile(dir), /^## Blockers\n\nNone$/m)
})

test('advance-plan and record-metric refuse an unknown phase with exit 1; a known phase advances', () => {
  const dir = project('unknown-phase', { phase: { plans: 3, summaries: 1 } })
  migrate(dir)
  const before = stateFile(dir)
  assert.equal(run(dir, 'state', 'advance-plan', '--phase', '99').status, 1)
  assert.equal(run(dir, 'state', 'record-metric', '--phase', '99', '--plan', '01', '--duration', '5m').status, 1)
  assert.equal(stateFile(dir), before)
  assert.equal(run(dir, 'state', 'advance-plan', '--phase', '07').status, 0)
})

test('record-metric refuses an unknown plan, and records a known one into the table and the total', () => {
  const dir = project('metric', { phase: { plans: 3, summaries: 1 } })
  migrate(dir)
  assert.equal(run(dir, 'state', 'record-metric', '--phase', '07', '--plan', '09', '--duration', '5m').status, 1)
  const ok = run(dir, 'state', 'record-metric', '--phase', '07', '--plan', '01', '--duration', '5m', '--tasks', '2', '--files', '3')
  assert.deepEqual(ok.json, { recorded: true, phase: '07', plan: '01', duration: '5m' })
  assert.match(stateFile(dir), /^\| Phase 07 P01 \| 5m \| 2 tasks \| 3 files \|$/m)
  assert.match(stateFile(dir), /^Total plans completed: 1$/m)
})

test('record-metric refuses a placeholder zero duration and records a real one', () => {
  const dir = project('metric-zero', { phase: { plans: 3, summaries: 1 } })
  migrate(dir)
  assert.equal(run(dir, 'state', 'record-metric', '--phase', '07', '--plan', '01', '--duration', '0m').status, 1)
  assert.equal(run(dir, 'state', 'record-metric', '--phase', '07', '--plan', '01', '--duration', '7 min').status, 0)
})

test('update-progress writes the percentage from disk; a non-percentage Progress line is left as it is', () => {
  const dir = project('progress', { phase: { plans: 4, summaries: 2 } })
  migrate(dir)
  assert.deepEqual(run(dir, 'state', 'update-progress').json, {
    updated: true, percent: 50, completed: 2, total: 4, unplanned_phases: 0, bar: '[█████░░░░░] 50%',
  })
  assert.match(stateFile(dir), /^Progress: \[█████░░░░░\] 50%$/m)

  const plain = project('progress-plain', { state: stateText({ progress: '1/22 phases' }), phase: { plans: 4, summaries: 2 } })
  migrate(plain)
  const r = run(plain, 'state', 'update-progress')
  assert.equal(r.json.updated, false)
  assert.equal(field(plain, 'Progress'), '1/22 phases')
})

test('record-metric on a STATE.md with no Performance Metrics section creates the section and the row', () => {
  const bare = '# State\n\n## Current Position\n\nPhase: 07 of 08 (Alpha)\nPlan: 1 of 3\nStatus: x\n'
  const dir = project('metric-bare', { state: bare, phase: { plans: 3, summaries: 1 } })
  migrate(dir)
  const r = run(dir, 'state', 'record-metric', '--phase', '07', '--plan', '01', '--duration', '4m')
  assert.equal(r.json.created_table, true)
  assert.match(stateFile(dir), /^## Performance Metrics$/m)
  assert.match(stateFile(dir), /^\| Phase 07 P01 \| 4m \| - tasks \| - files \|$/m)
})

test('update-progress counts an unplanned roadmap phase in the denominator', () => {
  const dir = project('progress-unplanned', { phase: { plans: 4, summaries: 2 } })
  fs.writeFileSync(path.join(dir, '.planning', 'ROADMAP.md'), '# Roadmap\n\n### Phase 08: Beta\n\n**Goal:** g\n')
  migrate(dir)
  assert.deepEqual(run(dir, 'state', 'update-progress').json, {
    updated: true, percent: 40, completed: 2, total: 5, unplanned_phases: 1, bar: '[████░░░░░░] 40%',
  })
})

test('update-progress answers Progress field not found when STATE.md has no Progress line', () => {
  const dir = project('progress-missing', { state: stateText().replace(/^Progress:.*\n/m, '') })
  migrate(dir)
  assert.deepEqual(run(dir, 'state', 'update-progress').json, { updated: false, reason: 'Progress field not found in STATE.md' })
})

test('an installed get-shit-done tree carries bin/state-store.js and runs state migrate', () => {
  const repo = path.resolve(__dirname, '../..')
  const { copyWithPathReplacement } = require(path.join(repo, 'bin', 'install.js'))
  const tree = path.join(root, 'install-tree', 'get-shit-done')
  copyWithPathReplacement(path.join(repo, 'get-shit-done'), tree, '~/.claude/', 'claude')
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(tree, 'node_modules'))
  assert.ok(fs.existsSync(path.join(tree, 'bin', 'state-store.js')))
  const dir = project('installed')
  const r = spawnSync(process.execPath, [path.join(tree, 'bin', 'gsd-tools.js'), 'state', 'migrate'], { cwd: dir, encoding: 'utf-8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(r.stdout).migrated, true)
  const render = spawnSync(process.execPath, [path.join(tree, 'bin', 'gsd-tools.js'), 'state', 'render'], { cwd: dir, encoding: 'utf-8' })
  assert.equal(render.status, 0, render.stderr)
})

test('dump: concurrent writers leave state_items.jsonl equal to the store, and state render rewrites a deleted file', async () => {
  const dir = project('dump-concurrent')
  migrate(dir)
  const results = await Promise.all([0, 1, 2, 3].map((n) => runAsync(dir, 'state', 'add-blocker', '--text', `b${n}`)))
  assert.deepEqual(results.map((r) => r.status), [0, 0, 0, 0])
  const store = require('../../get-shit-done/bin/state-store.js')
  const db = store.openStore(dir)
  const items = fs.readFileSync(path.join(dir, '.planning', 'state', 'state_items.jsonl'), 'utf-8')
  assert.equal(items, db.prepare('SELECT * FROM state_items ORDER BY id').all().map((r) => `${JSON.stringify(r)}\n`).join(''))
  assert.equal(items.trimEnd().split('\n').length, 4)
  db.close()
  const kv = path.join(dir, '.planning', 'state', 'kv.jsonl')
  const before = fs.readFileSync(kv, 'utf-8')
  fs.rmSync(kv)
  assert.equal(run(dir, 'state', 'render').status, 0)
  assert.equal(fs.readFileSync(kv, 'utf-8'), before)
})

const Database = require('better-sqlite3')
const snapDb = (dir) => new Database(path.join(dir, '.planning', 'gsd-state.db'), { readonly: true })
const blockers = (db) => db.prepare(`SELECT text FROM state_items WHERE list = 'blockers' ORDER BY id`).all().map((r) => r.text)
const commitAll = (dir, msg) => {
  git(dir, 'add', '.planning')
  git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', msg)
}

test('snapshot is a consistent copy holding rows still in the WAL, with no sidecar or temp file left', () => {
  const dir = project('snap-wal')
  migrate(dir)
  assert.equal(run(dir, 'state', 'snapshot').status, 0)
  let db = snapDb(dir)
  assert.deepEqual(blockers(db), [])
  db.close()
  const store = require('../../get-shit-done/bin/state-store.js')
  const reader = store.openStore(dir)
  reader.exec('BEGIN')
  reader.prepare('SELECT count(*) FROM state_items').get() // read tx blocks the checkpoint, so w1 stays in the WAL
  assert.equal(run(dir, 'state', 'add-blocker', '--text', 'w1').status, 0)
  const r = run(dir, 'state', 'snapshot')
  reader.exec('COMMIT')
  reader.close()
  assert.deepEqual(r.json, { snapshot: '.planning/gsd-state.db' })
  db = snapDb(dir)
  assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  assert.deepEqual(blockers(db), ['w1'])
  db.close()
  assert.deepEqual(fs.readdirSync(path.join(dir, '.planning')).filter((f) => /-wal$|\.tmp$/.test(f)), [])
})

test('state snapshot onto a path that cannot be replaced exits 1 with the cause', () => {
  const dir = project('snap-fail')
  migrate(dir)
  fs.mkdirSync(path.join(dir, '.planning', 'gsd-state.db'))
  const s = run(dir, 'state', 'snapshot')
  assert.equal(s.status, 1)
  assert.match(s.json.error, /rename|EISDIR|EEXIST|ENOTEMPTY|illegal operation/i)
})

test('restore reads the dump, never the snapshot', () => {
  const dir = project('snap-restore')
  migrate(dir)
  run(dir, 'state', 'snapshot')
  const snap = fs.readFileSync(path.join(dir, '.planning', 'gsd-state.db'))
  run(dir, 'state', 'add-blocker', '--text', 'late')
  const store = require('../../get-shit-done/bin/state-store.js')
  ;['', '-wal', '-shm'].forEach((x) => fs.rmSync(store.resolveStorePath(dir) + x, { force: true }))
  assert.equal(migrate(dir).status, 0)
  const db = store.openStore(dir)
  assert.deepEqual(blockers(db), ['late'])
  db.close()
  assert.deepEqual(fs.readFileSync(path.join(dir, '.planning', 'gsd-state.db')), snap)
})

test('git files: binary attribute, un-ignored backup paths, own lines kept, second write byte-equal', () => {
  const dir = project('git-files')
  fs.writeFileSync(path.join(dir, '.gitignore'), '*.db\nstate/\n')
  fs.writeFileSync(path.join(dir, '.planning', '.gitignore'), 'notes/\n')
  migrate(dir)
  const read = (f) => fs.readFileSync(path.join(dir, '.planning', f), 'utf-8')
  const [attrs, ignore] = [read('.gitattributes'), read('.gitignore')]
  const attr = execFileSync('git', ['check-attr', 'binary', '--', '.planning/gsd-state.db'], { cwd: dir, encoding: 'utf-8' })
  assert.match(attr, /binary: set/)
  assert.match(ignore, /^notes\/$/m)
  run(dir, 'state', 'snapshot')
  const ignored = (p) => spawnSync('git', ['check-ignore', '-q', p], { cwd: dir }).status === 0
  assert.equal(ignored('.planning/gsd-state.db'), false)
  assert.equal(ignored('.planning/state/kv.jsonl'), false)
  assert.equal(ignored('.planning/gsd-state.db.123.tmp'), true)
  run(dir, 'state', 'add-blocker', '--text', 'x')
  assert.deepEqual([read('.gitattributes'), read('.gitignore')], [attrs, ignore])
})

test('commit of a view also commits the backup paths; commit of another file does not', () => {
  const dir = project('commit-backup')
  migrate(dir)
  fs.writeFileSync(path.join(dir, 'other.txt'), 'x')
  const o = run(dir, 'commit', 'docs: other', '--files', 'other.txt')
  assert.equal(o.json?.committed, true, o.stdout + o.stderr)
  assert.equal(execFileSync('git', ['ls-files', '.planning'], { cwd: dir, encoding: 'utf-8' }), '')
  const c = run(dir, 'commit', 'docs: x', '--files', '.planning/STATE.md')
  assert.equal(c.json?.committed, true, c.stdout + c.stderr)
  const tracked = execFileSync('git', ['ls-files', '.planning/state', '.planning/.gitattributes', '.planning/.gitignore'], { cwd: dir, encoding: 'utf-8' })
  assert.match(tracked, /\.planning\/state\/kv\.jsonl/)
  assert.match(tracked, /\.planning\/\.gitattributes/)
  assert.equal(execFileSync('git', ['status', '--porcelain', '--', '.planning'], { cwd: dir, encoding: 'utf-8' }), '')
})

test('a both-sides snapshot change is a binary conflict resolved by state snapshot, holding both branches rows', () => {
  const dir = project('binary-merge')
  migrate(dir)
  const sn = run(dir, 'state', 'snapshot')
  assert.equal(sn.status, 0, sn.stdout)
  run(dir, 'commit', 'base', '--files', '.planning/STATE.md')
  const trunk = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, encoding: 'utf-8' }).trim()
  git(dir, 'checkout', '-q', '-b', 'b')
  run(dir, 'state', 'add-blocker', '--text', 'from-b')
  run(dir, 'state', 'snapshot')
  commitAll(dir, 'b')
  git(dir, 'checkout', '-q', trunk)
  run(dir, 'state', 'add-blocker', '--text', 'from-a')
  run(dir, 'state', 'snapshot')
  commitAll(dir, 'a')
  const merge = spawnSync('git', ['merge', 'b'], { cwd: dir, encoding: 'utf-8' })
  assert.notEqual(merge.status, 0, merge.stdout + execFileSync('git', ['ls-files', '.planning'], { cwd: dir, encoding: 'utf-8' }))
  const conflicted = execFileSync('git', ['diff', '--name-only', '--diff-filter=U'], { cwd: dir, encoding: 'utf-8' })
  assert.match(conflicted, /\.planning\/gsd-state\.db/)
  assert.ok(!fs.readFileSync(path.join(dir, '.planning', 'gsd-state.db')).includes('<<<<<<<'))
  assert.equal(run(dir, 'state', 'snapshot').status, 0)
  git(dir, 'add', '.planning/gsd-state.db')
  const db = snapDb(dir)
  assert.deepEqual(blockers(db), ['from-b', 'from-a'])
  db.close()
})
