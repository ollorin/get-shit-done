const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawn } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const store = require('../../lib/store/index.js')

const STORE_MODULE = path.resolve(__dirname, '../../lib/store/index.js')
let root

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' })

function makeRepo(name) {
  const dir = path.join(root, name)
  fs.mkdirSync(dir)
  git(dir, 'init', '-q')
  git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')
  return dir
}

function openWithPhase(name) {
  const db = store.openStore(makeRepo(name))
  store.createMilestone(db, { name: 'm', version: 'v1', status: 'active' })
  store.createPhase(db, { id: '62', milestoneId: store.getActiveMilestone(db).id, name: 'p', goal: 'g' })
  return db
}

const code = (c) => (e) => e.code === c

before(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-store-'))) })
after(() => fs.rmSync(root, { recursive: true, force: true }))

test('store path is gsd-state.db in the git common dir, shared by worktrees, and errors outside git', () => {
  const repo = makeRepo('repo')
  const wt = path.join(root, 'wt')
  git(repo, 'worktree', 'add', '-q', wt)
  const expected = path.join(repo, '.git', 'gsd-state.db')
  assert.equal(store.resolveStorePath(repo), expected)
  assert.equal(store.resolveStorePath(wt), expected)
  fs.mkdirSync(path.join(repo, 'sub'))
  assert.equal(store.resolveStorePath(path.join(repo, 'sub')), expected)

  const link = path.join(root, 'link')
  fs.symlinkSync(repo, link)
  assert.equal(store.resolveStorePath(link), expected)

  const plain = path.join(root, 'plain')
  fs.mkdirSync(plain)
  assert.throws(() => store.resolveStorePath(plain), code('NOT_A_GIT_REPO'))
  assert.equal(fs.existsSync(path.join(plain, '.planning')), false)
})

test('openStore sets WAL, foreign keys and user_version; a worktree sees the main checkout rows', () => {
  const repo = makeRepo('open')
  const wt = path.join(root, 'open-wt')
  git(repo, 'worktree', 'add', '-q', wt)
  const a = store.openStore(repo)
  assert.equal(a.pragma('journal_mode', { simple: true }), 'wal')
  assert.equal(a.pragma('foreign_keys', { simple: true }), 1)
  assert.equal(a.pragma('user_version', { simple: true }), 1)
  store.kvSet(a, 'k', 'v')
  const b = store.openStore(wt)
  assert.equal(store.kvGet(b, 'k'), 'v')
  a.close()
  b.close()
})

test('openStore refuses a store written by a newer schema', () => {
  const repo = makeRepo('newer')
  store.openStore(repo).pragma('user_version = 99')
  assert.throws(() => store.openStore(repo), code('STORE_TOO_NEW'))
})

test('tx rolls back on throw, nests, and takes the write lock immediately', () => {
  const db = openWithPhase('tx')
  assert.throws(() => store.tx(db, () => {
    store.updatePhaseStatus(db, '62', 'completed')
    throw new Error('boom')
  }), /boom/)
  assert.equal(store.getPhase(db, '62').status, 'pending')

  store.tx(db, () => {
    store.tx(db, () => store.updatePhaseStatus(db, '62', 'in_progress'))
    store.appendRunEvent(db, { eventType: 'e', phaseId: '62' })
  })
  assert.equal(store.getPhase(db, '62').status, 'in_progress')
  assert.equal(db.prepare('SELECT COUNT(*) c FROM run_events').get().c, 1)

  const other = store.openStore(path.dirname(path.dirname(db.name)))
  other.pragma('busy_timeout = 0')
  store.tx(db, () => assert.throws(() => store.tx(other, () => {}), code('SQLITE_BUSY')))
  other.close()
})

test('status allow-lists refuse synonyms and match the schema CHECK constraints', () => {
  const db = openWithPhase('status')
  assert.throws(() => store.updatePhaseStatus(db, '62', 'done'), code('BAD_STATUS'))
  assert.throws(() => store.assertStatus('nope', 'pending'), code('BAD_STATUS'))
  assert.throws(() => db.prepare("UPDATE phases SET status = 'done'").run(), /CHECK/)
  for (const [kind, table] of [['phase', 'phases'], ['plan', 'plans'], ['milestone', 'milestones']]) {
    const sql = db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(table).sql
    const listed = [...sql.match(/status IN \(([^)]*)\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1])
    assert.deepEqual(listed, store.STATUS[kind], kind)
  }
})

test('phases, plans, milestones: natural keys, dependencies, cascade', () => {
  const db = openWithPhase('crud')
  store.createPhase(db, { id: '62.1', milestoneId: store.getActiveMilestone(db).id, name: 'd', goal: 'g' })
  store.setPhaseDependencies(db, '62.1', ['62'])
  assert.deepEqual(store.getPhaseDependencies(db, '62.1'), ['62'])
  assert.deepEqual(store.listPhases(db).map((p) => p.id), ['62', '62.1'])
  assert.throws(() => store.getPhaseByNumber(db, '99'), code('PHASE_NOT_FOUND'))
  assert.throws(() => store.createPhase(db, { id: '62', milestoneId: 1, name: 'x', goal: 'g' }), /UNIQUE/)
  assert.throws(() => store.createPhase(db, { id: '70', milestoneId: 999, name: 'x', goal: 'g' }), /FOREIGN KEY/)

  store.createPlan(db, { id: '62-01', phaseId: '62', name: 'n', objective: 'o' })
  store.updatePlanStatus(db, '62-01', 'completed')
  assert.equal(store.getPlan(db, '62-01').status, 'completed')
  assert.deepEqual(store.listPlans(db, '62').map((p) => p.id), ['62-01'])
  assert.deepEqual(store.listPlans(db, '62.1'), [])
  store.appendRunEvent(db, { eventType: 'plan_done', phaseId: '62', planId: '62-01' })

  store.deletePhase(db, '62')
  assert.equal(store.getPlan(db, '62-01'), undefined)
  assert.equal(db.prepare('SELECT phase_id FROM run_events').get().phase_id, null)
})

test('only one milestone can be active', () => {
  const db = openWithPhase('active')
  assert.throws(() => store.createMilestone(db, { name: 'm2', version: 'v2', status: 'active' }), /UNIQUE/)
  db.prepare("UPDATE milestones SET status = 'archived'").run()
  assert.throws(() => store.getActiveMilestone(db), code('NO_ACTIVE_MILESTONE'))
})

test('kv set, overwrite, get, delete, list', () => {
  const db = openWithPhase('kv')
  store.kvSet(db, 'b', '1')
  store.kvSet(db, 'a', '1')
  store.kvSet(db, 'a', '2')
  assert.equal(store.kvGet(db, 'a'), '2')
  assert.deepEqual(store.kvList(db), [{ key: 'a', value: '2' }, { key: 'b', value: '1' }])
  store.kvDelete(db, 'a')
  assert.equal(store.kvGet(db, 'a'), undefined)
})

test('8 concurrent processes x 50 writes lose no row and hit no SQLITE_BUSY', async () => {
  const repo = makeRepo('concurrent')
  store.openStore(repo).close()
  const worker = `
    const { openStore, tx, kvSet } = require(process.argv[1])
    const db = openStore(process.argv[2])
    for (let i = 0; i < 50; i++) tx(db, () => kvSet(db, process.argv[3] + '-' + i, 'x'))
    db.close()`
  const run = (n) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', worker, STORE_MODULE, repo, `w${n}`], { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    child.stderr.on('data', (d) => { err += d })
    child.on('close', (c) => resolve({ c, err }))
  })
  const results = await Promise.all(Array.from({ length: 8 }, (_, n) => run(n)))
  assert.deepEqual(results.filter((r) => r.c !== 0), [])
  const db = store.openStore(repo)
  const keys = new Set(store.kvList(db).map((r) => r.key))
  for (let n = 0; n < 8; n++) for (let i = 0; i < 50; i++) assert.ok(keys.has(`w${n}-${i}`), `w${n}-${i}`)
  assert.equal(keys.size, 400)
  db.close()
})
