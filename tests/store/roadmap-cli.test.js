const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawn, spawnSync } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')

const TOOLS = path.resolve(__dirname, '../../get-shit-done/bin/gsd-tools.js')
let root

before(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-roadmap-cli-')) })
after(() => fs.rmSync(root, { recursive: true, force: true }))

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' })
const parseJson = (text) => { try { return JSON.parse(text) } catch { return null } }

function run(dir, ...args) {
  const r = spawnSync(process.execPath, [TOOLS, ...args], { cwd: dir, encoding: 'utf-8' })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: parseJson(r.stdout) }
}

const runAsync = (dir, ...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [TOOLS, ...args], { cwd: dir })
  let stdout = ''
  child.stdout.on('data', (d) => { stdout += d })
  child.on('close', (status) => resolve({ status, json: parseJson(stdout) }))
})

// A 4-phase roadmap (checklist, details, progress table) and a STATE.md that names the total.
function roadmapText(phases = 4) {
  const nums = Array.from({ length: phases }, (_, i) => i + 1)
  return [
    '# Roadmap', '', '## v1.0 Test', '',
    ...nums.map((n) => `- [ ] **Phase ${n}: Name${n}** - goal ${n}`), '',
    ...nums.flatMap((n) => [`### Phase ${n}: Name${n}`, `**Goal:** goal ${n}`, `**Depends on:** ${n === 1 ? 'Nothing' : `Phase ${n - 1}`}`, '**Plans:** TBD', '']),
    '## Progress', '', '| Phase | Name | Plans | Status |', '|-------|------|-------|--------|',
    ...nums.map((n) => `| ${n}. | Name${n} | 0/0 | Not started |`), '',
  ].join('\n')
}

const stateText = (phases = 4) => [
  '# Project State', '', '## Current Position', '',
  `Phase: 2 of ${phases} (Name2)`, 'Plan: 1 of 1', 'Status: Ready to plan', 'Last activity: 2026-12-17', '',
  `**Total Phases:** ${phases}`, '', '## Decisions', '', 'None yet.', '', '## Blockers', '', 'None', '',
].join('\n')

function project(name, { phases = 4, migrate = true } = {}) {
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, '.planning', 'phases'), { recursive: true })
  git(dir, 'init', '-q')
  git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')
  fs.writeFileSync(path.join(dir, '.planning', 'ROADMAP.md'), roadmapText(phases))
  fs.writeFileSync(path.join(dir, '.planning', 'STATE.md'), stateText(phases))
  if (migrate) assert.equal(run(dir, 'state', 'migrate').status, 0)
  return dir
}

const read = (dir, name) => fs.readFileSync(path.join(dir, '.planning', name), 'utf-8')
function query(dir, sql) {
  const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: dir, encoding: 'utf-8' }).trim()
  const db = new Database(path.join(fs.realpathSync(path.resolve(dir, common)), 'gsd-state.db'), { readonly: true })
  try { return db.prepare(sql).all() } finally { db.close() }
}
const phaseIds = (dir) => query(dir, 'SELECT id FROM phases ORDER BY id').map((r) => r.id)

test('two concurrent phase add processes take numbers 4 and 5 from the store', async () => {
  const dir = project('add-concurrent', { phases: 3 })
  const [a, b] = await Promise.all([runAsync(dir, 'phase', 'add', 'Alpha'), runAsync(dir, 'phase', 'add', 'Beta')])
  assert.deepEqual([a.status, b.status], [0, 0])
  assert.deepEqual([a.json.phase_number, b.json.phase_number].sort(), [4, 5])
  assert.deepEqual(phaseIds(dir), ['01', '02', '03', '04', '05'])
  const roadmap = read(dir, 'ROADMAP.md')
  assert.match(roadmap, /### Phase 4: /)
  assert.match(roadmap, /### Phase 5: /)
})

test('one phase add on a 3-phase roadmap gives 4 and a pending row', () => {
  const dir = project('add-one', { phases: 3 })
  const r = run(dir, 'phase', 'add', 'Gamma')
  assert.equal(r.json.phase_number, 4)
  assert.deepEqual(query(dir, `SELECT status, depends_on FROM phases WHERE id = '04'`), [{ status: 'pending', depends_on: '["03"]' }])
})

test('phase add on an unmigrated project exits 1 naming state migrate and changes nothing', () => {
  const dir = project('add-unmigrated', { migrate: false })
  const before = read(dir, 'ROADMAP.md')
  const r = run(dir, 'phase', 'add', 'x')
  assert.equal(r.status, 1)
  assert.match(r.json.hint, /gsd-tools state migrate/)
  assert.equal(read(dir, 'ROADMAP.md'), before)
  assert.deepEqual(fs.readdirSync(path.join(dir, '.planning', 'phases')), [])
})

test('phase insert numbers the decimal from the rows and adds a row', () => {
  const dir = project('insert')
  assert.equal(run(dir, 'phase', 'insert', '2', 'Fix').json.phase_number, '02.1')
  assert.equal(run(dir, 'phase', 'insert', '2', 'Fix again').json.phase_number, '02.2')
  assert.deepEqual(phaseIds(dir), ['01', '02', '02.1', '02.2', '03', '04'])
})

const storeFile = (dir) => path.join(fs.realpathSync(path.resolve(dir, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: dir, encoding: 'utf-8' }).trim())), 'gsd-state.db')
function exec(dir, sql) {
  const db = new Database(storeFile(dir))
  try { db.exec(sql) } finally { db.close() }
}
const phaseRows = (dir) => query(dir, 'SELECT id, name, status FROM phases ORDER BY id')

test('phase remove shifts content down onto the lower keys and marks the highest key removed', () => {
  const dir = project('remove')
  fs.mkdirSync(path.join(dir, '.planning', 'phases', '03-name3'))
  fs.writeFileSync(path.join(dir, '.planning', 'phases', '03-name3', '03-01-PLAN.md'), '---\nwave: 1\n---\n# p\n')
  assert.equal(run(dir, 'state', 'migrate').status, 0)
  exec(dir, "INSERT INTO run_events (event_type, phase_id) VALUES ('probe', '03')")
  const r = run(dir, 'phase', 'remove', '2')
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(phaseRows(dir), [
    { id: '01', name: 'Name1', status: 'pending' }, { id: '02', name: 'Name3', status: 'pending' },
    { id: '03', name: 'Name4', status: 'pending' }, { id: '04', name: 'Name4', status: 'removed' },
  ])
  assert.deepEqual(query(dir, 'SELECT id, phase_id, status FROM plans ORDER BY id'), [
    { id: '02-01', phase_id: '02', status: 'pending' }, { id: '03-01', phase_id: '03', status: 'removed' },
  ])
  assert.deepEqual(query(dir, "SELECT phase_id FROM run_events WHERE event_type = 'probe'"), [{ phase_id: '03' }])
  assert.match(read(dir, 'STATE.md'), /^Phase: 2 of 3 \(Name2\)$/m)
  assert.match(read(dir, 'STATE.md'), /^\*\*Total Phases:\*\* 3$/m)
  assert.match(read(dir, 'ROADMAP.md'), /### Phase 2: Name3/)
  assert.ok(fs.existsSync(path.join(dir, '.planning', 'phases', '02-name3', '02-01-PLAN.md')))
})

test('removing the last phase marks only it removed; phase add then revives that key', () => {
  const dir = project('remove-last')
  assert.equal(run(dir, 'phase', 'remove', '4').status, 0)
  assert.deepEqual(phaseRows(dir).map((r) => [r.id, r.status]), [['01', 'pending'], ['02', 'pending'], ['03', 'pending'], ['04', 'removed']])
  const added = run(dir, 'phase', 'add', 'Xray')
  assert.equal(added.status, 0, added.stderr)
  assert.deepEqual(phaseRows(dir).slice(3), [{ id: '04', name: 'Xray', status: 'pending' }])
  assert.equal(run(dir, 'phase', 'add', 'Yankee').json.padded, '05')
})

test('a state update after phase add does not revert the new phase (63-R03)', () => {
  const dir = project('no-revert', { phases: 3 })
  assert.equal(run(dir, 'phase', 'add', 'Delta').status, 0)
  assert.equal(run(dir, 'state', 'update', 'Status', 'X').status, 0)
  assert.match(read(dir, 'ROADMAP.md'), /### Phase 4: Delta/)
  assert.match(read(dir, 'STATE.md'), /^Status: X$/m)
})

const { makeProject, writeEvidence, gsd, completePhaseLikeWorkflow } = require('../helpers/roadmap-fixture.js')
const statusOf = (dir, id) => query(dir, `SELECT status FROM phases WHERE id = '${id}'`)[0].status

test('phase complete persists in the store and survives a later state update (63-R03)', () => {
  const dir = makeProject([{ n: '1', name: 'one' }, { n: '2', name: 'two' }, { n: '3', name: 'three' }])
  writeEvidence(dir, 1)
  assert.equal(gsd(dir, ['phase', 'checkpoint', '1', '--step', 'verify', '--status', 'passed']).rc, 0)
  assert.equal(gsd(dir, ['phase', 'complete', '1']).rc, 0)
  assert.equal(run(dir, 'state', 'update', 'Status', 'Y').status, 0)
  assert.equal(statusOf(dir, '01'), 'completed')
  assert.match(read(dir, 'ROADMAP.md'), /^- \[x\] \*\*Phase 1:/m)
  assert.match(read(dir, 'ROADMAP.md'), /^- \[ \] \*\*Phase 2:/m)
  assert.match(read(dir, 'STATE.md'), /^\*\*Status:\*\* Y$/m)
  assert.match(read(dir, 'STATE.md'), /^\*\*Current Phase:\*\* 2$/m)
})

test('phase complete refused for a missing SUMMARY writes no event and leaves the view bytes', () => {
  const dir = makeProject([{ n: '1', name: 'one' }])
  writeEvidence(dir, 1, { summary: false, verification: null })
  gsd(dir, ['phase', 'checkpoint', '1', '--step', 'verify', '--status', 'passed'])
  assert.equal(run(dir, 'state', 'migrate').status, 0)
  const before = read(dir, 'ROADMAP.md')
  const events = query(dir, `SELECT COUNT(*) AS n FROM run_events WHERE event_type = 'phase_complete'`)[0].n
  assert.equal(run(dir, 'phase', 'complete', '1').status, 1)
  assert.equal(query(dir, `SELECT COUNT(*) AS n FROM run_events WHERE event_type = 'phase_complete'`)[0].n, events)
  assert.equal(statusOf(dir, '01'), 'pending')
  assert.equal(read(dir, 'ROADMAP.md'), before)
})

test('update-plan-progress changes only its own phase row, never 1 or 12 for phase 2', () => {
  const dir = project('progress', { phases: 12 })
  const ph = path.join(dir, '.planning', 'phases', '02-name2')
  fs.mkdirSync(ph)
  fs.writeFileSync(path.join(ph, '02-01-PLAN.md'), '---\nwave: 1\n---\n# p\n')
  fs.writeFileSync(path.join(ph, '02-02-PLAN.md'), '---\nwave: 1\n---\n# p\n')
  fs.writeFileSync(path.join(ph, '02-01-SUMMARY.md'), '# s\n')
  assert.equal(run(dir, 'state', 'migrate').status, 0)
  const rows = (text) => text.split('\n').filter((l) => /^\| (1|2|12)\. /.test(l))
  const before = rows(read(dir, 'ROADMAP.md'))
  const r = run(dir, 'roadmap', 'update-plan-progress', '2')
  assert.equal(r.status, 0, r.stderr)
  const after = rows(read(dir, 'ROADMAP.md'))
  assert.equal(after[0], before[0])
  assert.equal(after[2], before[2])
  assert.match(after[1], /1\/2/)
  assert.equal(statusOf(dir, '02'), 'in_progress')
  assert.deepEqual(query(dir, 'SELECT id FROM plans ORDER BY id').map((p) => p.id), ['02-01', '02-02'])
})

test('phase insert adds the progress row under a ### Progress heading, and update-plan-progress then fills it', () => {
  const dir = project('progress-h3', { phases: 3, migrate: false })
  fs.writeFileSync(path.join(dir, '.planning', 'ROADMAP.md'), read(dir, 'ROADMAP.md').replace('## Progress', '### Progress'))
  assert.equal(run(dir, 'state', 'migrate').status, 0)
  const ins = run(dir, 'phase', 'insert', '2', 'Hot fix')
  assert.equal(ins.status, 0, ins.stderr)
  const row = () => read(dir, 'ROADMAP.md').split('\n').filter((l) => /^\| 0*2\.1\. /.test(l))
  assert.equal(row().length, 1)
  fs.writeFileSync(path.join(dir, ins.json.directory, '02.1-01-PLAN.md'), '---\nwave: 1\n---\n# p\n')
  const r = run(dir, 'roadmap', 'update-plan-progress', '2.1')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.table_updated, true)
  assert.match(row()[0], /0\/1/)
})

test('milestone complete marks the milestones row completed and the STATE status', () => {
  const dir = project('milestone')
  const r = run(dir, 'milestone', 'complete', 'v1.0', '--name', 'Test')
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(query(dir, `SELECT status FROM milestones WHERE version = 'v1.0'`), [{ status: 'completed' }])
  assert.match(read(dir, 'STATE.md'), /^Status: v1\.0 milestone complete$/m)
  assert.ok(fs.existsSync(path.join(dir, '.planning', 'milestones', 'v1.0-ROADMAP.md')))
})

test('init execute-phase migrates an unmigrated git project once (63-R05)', () => {
  const dir = project('init-migrates', { migrate: false })
  assert.equal(run(dir, 'init', 'execute-phase', '1', '--legacy').json.state_migrated, true)
  assert.equal(run(dir, 'state', 'update', 'Status', 'after-init').status, 0)
  const again = run(dir, 'init', 'execute-phase', '1', '--legacy').json
  assert.equal(again.state_migrated, false)
  assert.equal(run(dir, 'state', 'get', 'Status').json.Status, 'after-init')
})

test('init execute-phase reports a migrate refusal with exit 0 and leaves STATE.md alone', () => {
  const dir = project('init-refuses', { migrate: false })
  const conflicted = `${stateText()}\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> other\n`
  fs.writeFileSync(path.join(dir, '.planning', 'STATE.md'), conflicted)
  const r = run(dir, 'init', 'execute-phase', '1', '--legacy')
  assert.equal(r.status, 0)
  assert.equal(r.json.state_migrated, false)
  assert.match(r.json.state_migrate_error, /merge conflict markers/)
  assert.equal(read(dir, 'STATE.md'), conflicted)
})

test('roadmap record refuses a status synonym and writes no event; completed on a complete phase records complete', () => {
  const dir = makeProject([{ n: '1', name: 'one' }])
  assert.equal(run(dir, 'state', 'migrate').status, 0)
  const count = () => query(dir, 'SELECT COUNT(*) AS n FROM run_events WHERE event_type <> \'gate_baseline\'')[0].n
  const before = count()
  for (const result of ['done', '{"status":"ok"}']) {
    const r = run(dir, 'roadmap', 'record', '--phase', '1', '--result', result)
    assert.equal(r.status, 1, result)
    assert.match(r.stderr + r.stdout, /unknown status "(done|ok)"; allowed: completed\|gaps_found/)
  }
  assert.equal(count(), before)
  writeEvidence(dir, 1)
  completePhaseLikeWorkflow(dir, 1)
  assert.equal(run(dir, 'roadmap', 'record', '--phase', '1', '--result', 'completed').json.action, 'complete')
})
