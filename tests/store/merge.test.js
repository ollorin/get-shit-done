const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawn, spawnSync } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const store = require('../../get-shit-done/bin/state-store.js')
const decisions = require('../../get-shit-done/bin/decisions.js')
const { insertEvent } = require('../../get-shit-done/bin/execution-log.js')

const TOOLS = path.resolve(__dirname, '../../get-shit-done/bin/gsd-tools.js')
const DECISIONS = path.resolve(__dirname, '../../get-shit-done/bin/decisions.js')
let root

before(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-merge-'))) })
after(() => fs.rmSync(root, { recursive: true, force: true }))

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_MERGE_AUTOEDIT: 'no' } })
const parseJson = (text) => { try { return JSON.parse(text) } catch { return null } }
const run = (dir, ...args) => {
  const r = spawnSync(process.execPath, [TOOLS, ...args], { cwd: dir, encoding: 'utf-8' })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: parseJson(r.stdout) }
}
const runAsync = (dir, ...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [TOOLS, ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] })
  let stdout = ''
  child.stdout.on('data', (d) => { stdout += d })
  child.on('close', (status) => resolve({ status, json: parseJson(stdout) }))
})

const withDb = (dir, fn) => {
  const db = store.openStore(dir)
  try { return fn(db) } finally { db.close() }
}
const write = (dir, fn) => withDb(dir, (db) => store.tx(db, () => fn(db)))
const setStatus = (dir, id, status) => write(dir, (db) => db.prepare('UPDATE phases SET status = ? WHERE id = ?').run(status, id))
const phaseRow = (dir, id) => withDb(dir, (db) => db.prepare('SELECT * FROM phases WHERE id = ?').get(id))
const settle = (dir) => write(dir, () => {})
const snapshot = (dir) => withDb(dir, (db) => Object.fromEntries(store.dumpTables(db).map((t) => [t, db.prepare(`SELECT * FROM "${t}"`).all().map((r) => JSON.stringify(r)).sort()])))
const stateFiles = (dir) => Object.fromEntries(fs.readdirSync(path.join(dir, '.planning', 'state')).sort().map((f) => [f, fs.readFileSync(path.join(dir, '.planning', 'state', f), 'utf-8')]))
const conflictsOf = (dir) => run(dir, 'state', 'conflicts').json

function addDecisions(dir, tag, n) {
  write(dir, (db) => Array.from({ length: n }, (_, i) => decisions.put(db, {
    id: decisions.nextId(decisions.load(db), 'decision'), kind: 'decision', ts: new Date().toISOString(), source: 's', prd: null,
    question: `q-${tag}-${i}`, phases: [], global: true, answer: 'a', status: 'active'
  })))
}
const addEvents = (dir, tag, n) => write(dir, (db) => Array.from({ length: n }, (_, i) => insertEvent(db, { type: 'probe', tag, i })))
const countOf = (dir, sql) => withDb(dir, (db) => db.prepare(sql).get().n)

function roadmap(n) {
  const nums = Array.from({ length: n }, (_, i) => i + 1)
  return ['# Roadmap', '', '## v1.0 Test', '',
    ...nums.map((k) => `- [ ] **Phase ${k}: Name${k}** - goal ${k}`), '',
    ...nums.flatMap((k) => [`### Phase ${k}: Name${k}`, `**Goal:** goal ${k}`, `**Depends on:** ${k === 1 ? 'Nothing' : `Phase ${k - 1}`}`, '**Plans:** TBD', '']),
    '## Progress', '', '| Phase | Name | Plans | Status |', '|-------|------|-------|--------|',
    ...nums.map((k) => `| ${k}. | Name${k} | 0/0 | Not started |`), ''].join('\n')
}
const stateText = (n) => ['# Project State', '', '## Current Position', '', `Phase: 2 of ${n} (Name2)`, 'Plan: 1 of 1', 'Status: Ready to plan', 'Last activity: 2026-12-17', '',
  `**Total Phases:** ${n}`, '', '## Decisions', '', 'None yet.', '', '## Blockers', '', 'None', ''].join('\n')

const identify = (dir, who) => { git(dir, 'config', 'user.name', who); git(dir, 'config', 'user.email', `${who}@t`) }
const save = (dir, msg) => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', msg) }
const pull = (dir, mode = 'merge') => git(dir, 'pull', '-q', mode === 'rebase' ? '--rebase' : '--no-rebase')
const clone = (origin, name, who) => { const dir = path.join(root, name); git(root, 'clone', '-q', origin, dir); identify(dir, who); return dir }

// Bare remote plus clones A (a@t) and B (b@t) of a migrated 4-phase project.
function pair(name) {
  const origin = path.join(root, `${name}.git`)
  git(root, 'init', '-q', '--bare', '-b', 'main', origin)
  const a = path.join(root, `${name}-a`)
  fs.mkdirSync(path.join(a, '.planning'), { recursive: true })
  git(a, 'init', '-q', '-b', 'main')
  identify(a, 'a')
  fs.writeFileSync(path.join(a, '.planning', 'ROADMAP.md'), roadmap(4))
  fs.writeFileSync(path.join(a, '.planning', 'STATE.md'), stateText(4))
  assert.equal(run(a, 'state', 'migrate').status, 0)
  write(a, (db) => ['01', '03'].forEach((id) => db.prepare(`INSERT INTO plans (id, phase_id, name, objective, status) VALUES (?, ?, 'p', 'o', 'pending')`).run(`${id}-01`, id)))
  save(a, 'base')
  git(a, 'remote', 'add', 'origin', origin)
  git(a, 'push', '-q', '-u', 'origin', 'main')
  return { origin, a, b: clone(origin, `${name}-b`, 'b') }
}
const push = (dir) => { settle(dir); save(dir, 'work'); git(dir, 'push', '-q') }
const noMarkers = (dir) => fs.readdirSync(path.join(dir, '.planning'), { recursive: true }).filter((f) => !f.includes('.tmp'))
  .forEach((f) => { const p = path.join(dir, '.planning', f); if (fs.statSync(p).isFile()) assert.ok(!/^<<<<<<< /m.test(fs.readFileSync(p, 'utf-8')), f) })

function converge(name, { mode, first }) {
  const { a, b } = pair(name)
  const [one, two] = first === 'a' ? [a, b] : [b, a]
  const baseDecisions = countOf(a, 'SELECT COUNT(*) AS n FROM decisions')
  ;[[a, 'a', '1'], [b, 'b', '3']].forEach(([dir, tag, phase]) => {
    addDecisions(dir, tag, 2)
    addEvents(dir, tag, 3)
    assert.equal(run(dir, 'phase', 'verdict', phase, '--status', 'gaps_found', '--commit', 'abc1234').status, 0)
    write(dir, (db) => db.prepare(`UPDATE plans SET status = 'completed' WHERE id = ?`).run(`0${phase}-01`))
    save(dir, tag)
  })
  git(one, 'push', '-q')
  pull(two, mode)
  push(two)
  pull(one, mode)
  settle(one)
  assert.deepEqual(snapshot(a), snapshot(b))
  assert.deepEqual(stateFiles(a), stateFiles(b))
  assert.equal(countOf(a, 'SELECT COUNT(*) AS n FROM decisions'), baseDecisions + 4)
  assert.equal(countOf(a, `SELECT COUNT(*) AS n FROM run_events WHERE event_type = 'probe'`), 6)
  assert.equal(conflictsOf(a).count, 0)
  assert.equal(conflictsOf(b).count, 0)
  ;[a, b].forEach((dir) => assert.deepEqual(withDb(dir, (db) => db.prepare('SELECT id, status FROM plans ORDER BY id').all()), [{ id: '01-01', status: 'completed' }, { id: '03-01', status: 'completed' }]))
  noMarkers(a)
  noMarkers(b)
}

test('two clones converge after a merge pull, A pushing first', () => converge('conv-ab', { mode: 'merge', first: 'a' }))
test('two clones converge after a merge pull, B pushing first', () => converge('conv-ba', { mode: 'merge', first: 'b' }))
test('two clones converge after a rebase pull', () => converge('conv-rebase', { mode: 'rebase', first: 'a' }))

test('a clone of a merge committed without GSD gets the same store', () => {
  const { a, b, origin } = pair('third')
  addDecisions(a, 'a', 2)
  addDecisions(b, 'b', 2)
  setStatus(a, '01', 'gaps_found')
  setStatus(b, '03', 'human_needed')
  settle(a); save(a, 'a')
  settle(b); save(b, 'b')
  git(b, 'push', '-q')
  git(a, 'fetch', '-q')
  git(a, 'merge', '-q', 'origin/main')
  git(a, 'push', '-q')
  const c = clone(origin, 'third-c', 'c')
  assert.equal(conflictsOf(c).count, 0)
  settle(a); settle(c)
  assert.deepEqual(snapshot(c), snapshot(a))
  assert.equal(countOf(c, 'SELECT COUNT(*) AS n FROM decisions'), 4)
})

test('edit on one clone, removal on the other: one conflict on phase 02, later rows match the removal', () => {
  const { a, b } = pair('probe')
  setStatus(a, '02', 'gaps_found')
  push(a)
  assert.equal(run(b, 'phase', 'remove', '2').status, 0)
  settle(b); save(b, 'remove')
  pull(b)
  const onB = conflictsOf(b)
  assert.equal(onB.count, 1)
  assert.equal(onB.conflicts[0].table, 'phases')
  assert.equal(onB.conflicts[0].key, '02')
  push(b)
  pull(a)
  const roadmapPath = path.join(a, '.planning', 'ROADMAP.md')
  fs.appendFileSync(roadmapPath, 'UNION-MERGE-RESIDUE\n')
  assert.equal(run(a, 'state', 'conflicts').status, 0)
  assert.equal(run(a, 'state', 'update', 'Status', 'Ready to plan').status, 0)
  assert.ok(!fs.readFileSync(roadmapPath, 'utf-8').includes('UNION-MERGE-RESIDUE'))
  assert.equal(conflictsOf(a).count, 1)
  settle(a)
  ;['02', '03', '04'].forEach((id) => assert.deepEqual(phaseRow(a, id).name, phaseRow(b, id).name))
  assert.equal(phaseRow(a, '04').status, 'removed')
  assert.equal(phaseRow(a, '03').rev, phaseRow(b, '03').rev)
})

// Both clones set phase 01 differently; B has pulled A's work and holds the conflict.
function bothEdit(name) {
  const { a, b } = pair(name)
  setStatus(a, '01', 'gaps_found')
  push(a)
  setStatus(b, '01', 'human_needed')
  save(b, 'b')
  pull(b)
  return { a, b }
}

test('both edit one phase: the pull-import names state conflicts, the listing shows both versions, the newer wins', () => {
  const { b } = bothEdit('both')
  const r = run(b, 'state', 'conflicts')
  assert.equal(r.stderr.split('\n').filter((l) => l.includes('state conflicts')).length, 1)
  assert.equal(r.status, 0)
  const [c] = r.json.conflicts
  assert.deepEqual([r.json.count, c.table, c.key, c.versions.length], [1, 'phases', '01', 2])
  assert.deepEqual(c.versions.map((v) => v.who).sort(), ['a <a@t>', 'b <b@t>'])
  c.versions.forEach((v) => {
    assert.match(v.when, /^\d{4}-\d\d-\d\dT/)
    assert.equal(v.resolve, `gsd-tools state resolve phases 01 ${v.rev}`)
    assert.equal(v.value.id, '01')
  })
  assert.deepEqual(c.versions.map((v) => v.value.status).sort(), ['gaps_found', 'human_needed'])
  assert.equal(c.versions[0].rev, phaseRow(b, '01').rev)
  assert.equal(run(b, 'phase', 'verdict', '3', '--status', 'gaps_found', '--commit', 'abc1234').status, 0)
})

test('a one-sided edit lists nothing', () => {
  const { a, b } = pair('one-sided')
  setStatus(a, '01', 'gaps_found')
  push(a)
  pull(b)
  assert.equal(conflictsOf(b).count, 0)
})

test('edit against removal lists the removed version', () => {
  const { a, b } = pair('edit-remove')
  setStatus(a, '04', 'gaps_found')
  push(a)
  assert.equal(run(b, 'phase', 'remove', '4').status, 0)
  save(b, 'remove')
  pull(b)
  const [c] = conflictsOf(b).conflicts.filter((x) => x.table === 'phases')
  assert.equal(c.key, '04')
  assert.deepEqual(c.versions.map((v) => v.value.status).sort(), ['gaps_found', 'removed'])
})

test('two phase add on one number list a conflict with both names', () => {
  const { a, b } = pair('same-number')
  assert.equal(run(a, 'phase', 'add', 'Xray').status, 0)
  push(a)
  assert.equal(run(b, 'phase', 'add', 'Yankee').status, 0)
  save(b, 'b')
  pull(b)
  const c = conflictsOf(b).conflicts.find((x) => x.table === 'phases')
  assert.equal(c.key, '05')
  assert.deepEqual(c.versions.map((v) => v.value.name).sort(), ['Xray', 'Yankee'])
})

test('resolve keeps the chosen version on both clones, whichever side is chosen', () => {
  ;['gaps_found', 'human_needed'].forEach((keep, i) => {
    const { a, b } = bothEdit(`resolve-${i}`)
    const version = conflictsOf(b).conflicts[0].versions.find((v) => v.value.status === keep)
    const bad = run(b, 'state', 'resolve', 'phases', '01', 'nope')
    assert.deepEqual([bad.status, bad.json.error], [1, 'unknown rev'])
    assert.equal(phaseRow(b, '01').status, 'human_needed')
    const done = run(b, 'state', 'resolve', 'phases', '01', version.rev)
    assert.equal(done.status, 0, done.stdout)
    assert.equal(phaseRow(b, '01').status, keep)
    push(b)
    pull(a)
    assert.equal(conflictsOf(a).count, 0)
    assert.equal(conflictsOf(b).count, 0)
    assert.equal(phaseRow(a, '01').status, keep)
  })
})

test('two concurrent resolves: one applies, the other refuses', async () => {
  const { b } = bothEdit('resolve-race')
  const { rev } = conflictsOf(b).conflicts[0].versions[0]
  const results = await Promise.all([runAsync(b, 'state', 'resolve', 'phases', '01', rev), runAsync(b, 'state', 'resolve', 'phases', '01', rev)])
  assert.deepEqual(results.map((r) => r.status).sort(), [0, 1])
  assert.match(results.find((r) => r.status === 1).json.error, /^no conflict/)
  assert.equal(conflictsOf(b).count, 0)
})

test('a clean clone lists no conflicts, raw and json', () => {
  const { a } = pair('empty')
  const r = run(a, 'state', 'conflicts')
  assert.equal(r.status, 0)
  assert.deepEqual(r.json, { count: 0, conflicts: [], message: 'no conflicts' })
  assert.equal(run(a, 'state', 'conflicts', '--raw').stdout.trim(), 'no conflicts')
})

test('an uncommitted version is listed with who uncommitted', () => {
  const { b } = bothEdit('uncommitted')
  setStatus(b, '01', 'blocked')
  const r = run(b, 'state', 'conflicts')
  assert.equal(r.status, 0)
  assert.deepEqual(r.json.conflicts[0].versions.map((v) => v.who).sort(), ['a <a@t>', 'uncommitted'])
})

test('50 decisions and 500 events allocated offline on each clone merge with distinct ids', () => {
  const { a, b } = pair('ids')
  const before = { d: countOf(a, 'SELECT COUNT(*) AS n FROM decisions'), e: countOf(a, 'SELECT COUNT(*) AS n FROM run_events') }
  ;[a, b].forEach((dir, i) => { addDecisions(dir, `x${i}`, 50); addEvents(dir, `x${i}`, 500); settle(dir); save(dir, `w${i}`) })
  git(a, 'push', '-q')
  pull(b)
  push(b)
  pull(a)
  settle(a)
  assert.deepEqual(snapshot(a), snapshot(b))
  assert.equal(countOf(a, 'SELECT COUNT(DISTINCT id) AS n FROM decisions'), before.d + 100)
  assert.equal(countOf(a, 'SELECT COUNT(DISTINCT id) AS n FROM run_events'), countOf(a, 'SELECT COUNT(*) AS n FROM run_events'))
  assert.ok(countOf(a, 'SELECT COUNT(*) AS n FROM run_events') >= before.e + 1000)
  assert.equal(countOf(a, `SELECT COUNT(*) AS n FROM run_events WHERE event_type = 'probe'`), 1000)
  assert.equal(conflictsOf(a).count, 0)
})

test('old numbered and new random decision ids are both cited after a merge', () => {
  const { a, b } = pair('cite')
  write(a, (db) => decisions.put(db, { id: 'D-01', kind: 'decision', ts: new Date().toISOString(), source: 's', prd: null, question: 'old', phases: ['3'], answer: 'a', status: 'active' }))
  save(a, 'old')
  git(a, 'push', '-q')
  pull(b)
  const added = spawnSync(process.execPath, [DECISIONS, 'add', '--kind', 'decision', '--source', 's', '--question', 'new', '--answer', 'a', '--phases', '3', '--cwd', b], { encoding: 'utf-8' })
  assert.equal(added.status, 0, added.stderr)
  const newId = JSON.parse(added.stdout).id
  assert.match(newId, /^D-[a-z]\d[a-z0-9]{4}$/)
  push(b)
  pull(a)
  fs.writeFileSync(path.join(root, 'cite-PLAN.md'), `cites D-01 and ${newId}`)
  ;[a, b].forEach((dir) => {
    const r = spawnSync(process.execPath, [DECISIONS, 'check-plan', '--phase', '3', path.join(root, 'cite-PLAN.md'), '--cwd', dir], { encoding: 'utf-8' })
    assert.equal(r.status, 0, r.stdout + r.stderr)
  })
})

// Each clone completes v1.0 and starts its own milestone; a pull in either order brings two active milestones and nothing refuses.
test('two milestones started on two clones merge in both pull orders and every command still works', () => {
  ;['a', 'b'].forEach((first) => {
    const { a, b } = pair(`ms-${first}`)
    ;[[a, 'v2.0'], [b, 'v3.0']].forEach(([dir, version]) => {
      write(dir, (db) => {
        db.prepare(`UPDATE milestones SET status = 'completed'`).run()
        db.prepare(`INSERT INTO milestones (id, name, version, status) VALUES (?, ?, ?, 'active')`).run(version === 'v2.0' ? 200 : 300, `M ${version}`, version)
      })
      save(dir, version)
    })
    const [one, two] = first === 'a' ? [a, b] : [b, a]
    git(one, 'push', '-q')
    pull(two)
    push(two)
    pull(one)
    ;[a, b].forEach((dir) => {
      assert.equal(conflictsOf(dir).count, 0)
      assert.equal(run(dir, 'state', 'update', 'Status', 'Ready to plan').status, 0)
      assert.deepEqual(withDb(dir, (db) => db.prepare(`SELECT version FROM milestones WHERE status = 'active' ORDER BY version`).all()), [{ version: 'v2.0' }, { version: 'v3.0' }])
    })
    assert.deepEqual(snapshot(a).milestones, snapshot(b).milestones)
  })
})

test('a run_events conflict lists a resolve command that applies', () => {
  const { a } = pair('ev-conflict')
  write(a, (db) => db.prepare(`INSERT INTO run_events (id, event_type, data) VALUES ('7', 'probe', '{"v":1}')`).run())
  const file = path.join(a, '.planning', 'state', 'run_events.jsonl')
  fs.appendFileSync(file, `${JSON.stringify({ id: '7', event_type: 'probe', phase_id: null, plan_id: null, data: '{"v":2}', created_at: '2026-01-01 00:00:00' })}\n`)
  const r = run(a, 'state', 'conflicts')
  assert.equal(r.status, 0, r.stderr)
  const c = r.json.conflicts.find((x) => x.table === 'run_events')
  assert.equal(c.versions.length, 2)
  c.versions.forEach((v) => assert.equal(v.resolve, `gsd-tools state resolve run_events 7 ${v.rev}`))
  const keep = c.versions.find((v) => v.value.data === '{"v":1}')
  assert.equal(run(a, 'state', 'resolve', 'run_events', '7', keep.rev).status, 0)
  assert.equal(conflictsOf(a).count, 0)
  assert.equal(withDb(a, (db) => db.prepare(`SELECT data FROM run_events WHERE id = '7'`).get().data), '{"v":1}')
})

const WT_DATA = { timestamp: '2026-12-18T13:15:40.589Z', type: 'worktree_add', branch: 'wt/67', phase: '67', plan: null }
const wtLine = (id, data) => `${JSON.stringify({ id, event_type: 'worktree_add', phase_id: null, plan_id: null, data: JSON.stringify(data), created_at: '2026-12-18 13:15:40' })}\n`

test('a legacy path-bearing worktree event and its stripped twin import to one row with no conflict and no path in the dump', () => {
  const { a } = pair('legacy-path')
  const file = path.join(a, '.planning', 'state', 'run_events.jsonl')
  fs.appendFileSync(file, wtLine(9001, { ...WT_DATA, path: '/Users/x/wt-67' }) + wtLine(9001, WT_DATA))
  settle(a)
  assert.equal(countOf(a, 'SELECT COUNT(*) AS n FROM run_events WHERE id = 9001'), 1)
  assert.equal(conflictsOf(a).count, 0)
  const dump = fs.readFileSync(file, 'utf-8')
  assert.equal(dump.split('\n').filter((l) => l.includes('"id":9001')).length, 1)
  assert.ok(!dump.includes('/Users/x'))
})

test('a real two-head conflict lists both heads', () => {
  const { a } = pair('two-heads')
  const file = path.join(a, '.planning', 'state', 'run_events.jsonl')
  fs.appendFileSync(file, wtLine(9002, WT_DATA) + wtLine(9002, { ...WT_DATA, branch: 'wt/other' }))
  settle(a)
  const { conflicts } = conflictsOf(a)
  assert.deepEqual(conflicts.map((c) => [c.table, c.key, c.versions.length]), [['run_events', '9002', 2]])
  assert.deepEqual(conflicts[0].versions.map((v) => JSON.parse(v.value.data).branch).sort(), ['wt/67', 'wt/other'])
})
