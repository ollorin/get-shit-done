const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawn } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const store = require('../../get-shit-done/bin/state-store.js')

const STORE_MODULE = path.resolve(__dirname, '../../get-shit-done/bin/state-store.js')
let root

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' })

function makeRepo(name) {
  const dir = path.join(root, name)
  fs.mkdirSync(dir)
  git(dir, 'init', '-q')
  git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')
  return dir
}

// Schema rows are written as SQL here: the store exports no row helpers (only commands use it).
function openWithPhase(name) {
  const db = store.openStore(makeRepo(name))
  db.prepare("INSERT INTO milestones (name, version, status) VALUES ('m', 'v1', 'active')").run()
  db.prepare("INSERT INTO phases (id, milestone_id, name, goal, status) VALUES ('62', 1, 'p', 'g', 'pending')").run()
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

test('a refused directory is not cached: once it becomes a repository the same process resolves it', () => {
  const later = path.join(root, 'later')
  fs.mkdirSync(later)
  assert.throws(() => store.resolveStorePath(later), code('NOT_A_GIT_REPO'))
  git(later, 'init', '-q')
  assert.equal(store.resolveStorePath(later), path.join(later, '.git', 'gsd-state.db'))
})

test('openStore sets WAL, foreign keys and user_version; a worktree sees the main checkout rows', () => {
  const repo = makeRepo('open')
  const wt = path.join(root, 'open-wt')
  git(repo, 'worktree', 'add', '-q', wt)
  const a = store.openStore(repo)
  assert.equal(a.pragma('journal_mode', { simple: true }), 'wal')
  assert.equal(a.pragma('foreign_keys', { simple: true }), 1)
  assert.equal(a.pragma('user_version', { simple: true }), 6)
  a.prepare("INSERT INTO kv (key, value) VALUES ('k', 'v')").run()
  const b = store.openStore(wt)
  assert.equal(b.prepare("SELECT value FROM kv WHERE key = 'k'").get().value, 'v')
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
  const setStatus = (status) => db.prepare('UPDATE phases SET status = ? WHERE id = ?').run(status, '62')
  const statusOf = () => db.prepare("SELECT status FROM phases WHERE id = '62'").get().status
  assert.throws(() => store.tx(db, () => {
    setStatus('completed')
    throw new Error('boom')
  }), /boom/)
  assert.equal(statusOf(), 'pending')

  store.tx(db, () => {
    store.tx(db, () => setStatus('in_progress'))
    db.prepare("INSERT INTO run_events (event_type, phase_id) VALUES ('e', '62')").run()
  })
  assert.equal(statusOf(), 'in_progress')
  assert.equal(db.prepare('SELECT COUNT(*) c FROM run_events').get().c, 1)

  const other = store.openStore(path.dirname(path.dirname(db.name)))
  other.pragma('busy_timeout = 0')
  store.tx(db, () => assert.throws(() => store.tx(other, () => {}), code('SQLITE_BUSY')))
  other.close()
})

test('phases and plans: dependencies, natural keys, foreign keys, cascade', () => {
  const db = openWithPhase('crud')
  db.prepare("INSERT INTO phases (id, milestone_id, name, goal, status, depends_on) VALUES ('62.1', 1, 'd', 'g', 'pending', '[\"62\"]')").run()
  assert.deepEqual(JSON.parse(db.prepare("SELECT depends_on FROM phases WHERE id = '62.1'").get().depends_on), ['62'])
  assert.throws(() => db.prepare("INSERT INTO phases (id, milestone_id, name, goal, status) VALUES ('62', 1, 'x', 'g', 'pending')").run(), /UNIQUE/)
  assert.throws(() => db.prepare("INSERT INTO phases (id, milestone_id, name, goal, status) VALUES ('70', 999, 'x', 'g', 'pending')").run(), /FOREIGN KEY/)

  db.prepare("INSERT INTO plans (id, phase_id, name, objective, status) VALUES ('62-01', '62', 'n', 'o', 'completed')").run()
  db.prepare("INSERT INTO run_events (event_type, phase_id, plan_id) VALUES ('plan_done', '62', '62-01')").run()
  db.prepare("DELETE FROM phases WHERE id = '62'").run()
  assert.equal(db.prepare("SELECT COUNT(*) c FROM plans WHERE id = '62-01'").get().c, 0)
  assert.equal(db.prepare('SELECT phase_id FROM run_events').get().phase_id, null)
})

test('no unique index on a dumped table besides its primary key: two active milestones, a repeated name and version insert', () => {
  const db = openWithPhase('active')
  db.prepare("INSERT INTO milestones (name, version, status) VALUES ('m2', 'v2', 'active'), ('m2', 'v2', 'active')").run()
  assert.ok(db.prepare("SELECT COUNT(*) c FROM milestones WHERE status = 'active'").get().c >= 2)
  const unique = store.dumpTables(db).flatMap((t) => db.pragma(`index_list("${t}")`).filter((i) => i.unique && i.origin !== 'pk').map((i) => `${t}.${i.name}`))
  assert.deepEqual(unique, [])
})

test('8 concurrent processes x 50 writes lose no row and hit no SQLITE_BUSY', async () => {
  const repo = makeRepo('concurrent')
  store.openStore(repo).close()
  const worker = `
    const { openStore, tx } = require(process.argv[1])
    const db = openStore(process.argv[2])
    const put = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)')
    for (let i = 0; i < 50; i++) tx(db, () => put.run(process.argv[3] + '-' + i, 'x'))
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
  const keys = new Set(db.prepare('SELECT key FROM kv').all().map((r) => r.key))
  for (let n = 0; n < 8; n++) for (let i = 0; i < 50; i++) assert.ok(keys.has(`w${n}-${i}`), `w${n}-${i}`)
  assert.equal(keys.size, 400)
  db.close()
})

test('get-shit-done/bin writes no state view or former state file outside renderViews and the importer', () => {
  const binDir = path.resolve(__dirname, '../../get-shit-done/bin')
  const sources = Object.fromEntries(fs.readdirSync(binDir).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))
    .map((f) => [f, fs.readFileSync(path.join(binDir, f), 'utf8')]))
  const tools = sources['gsd-tools.js']
  const start = tools.indexOf('function migrateState(')
  const importer = tools.slice(start, tools.indexOf('\n}\n', start))
  assert.ok(importer.includes('EXECUTION_LOG.md'), 'control: the importer names the legacy log')
  const rest = { ...sources, 'gsd-tools.js': tools.replace(importer, '') }
  const forbidden = /(atomicWriteFileSync|writeFileSync)\((statePath|roadmapPath)|(write|append)\w*\([^)\n]*(EXECUTION_LOG|DEFERRED\.json|execution-state\.json|CHECKPOINT\.json|DECISIONS\.jsonl|dispatch-leases)/i
  const hits = Object.entries(rest).filter(([, text]) => forbidden.test(text)).map(([f]) => f)
  assert.deepEqual(hits, [])
})

test('no product code deletes a row of a dumped table or rewrites a dumped key', () => {
  const binDir = path.resolve(__dirname, '../../get-shit-done/bin')
  const forbidden = /DELETE FROM (milestones|phases|plans|decisions|run_events|state_items|kv)\b|UPDATE (phases|plans) SET (id|phase_id)\b|UPDATE (run_events|decisions) SET/
  const cut = (text, from, to) => text.slice(0, text.indexOf(from)) + text.slice(text.indexOf(to, text.indexOf(from)))
  const cutMigrations = (f, text) => (f === 'state-store.js' ? cut(cut(cut(text, 'const MIGRATIONS', '\n]\n'), 'function migrateV5', '\n}\n'), 'function migrateV6', '\n}\n') : text)
  const hits = fs.readdirSync(binDir).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))
    .filter((f) => forbidden.test(cutMigrations(f, fs.readFileSync(path.join(binDir, f), 'utf8'))))
  assert.deepEqual(hits, [])
})

function dumpRepo(name) {
  const repo = makeRepo(name)
  fs.mkdirSync(path.join(repo, '.planning'))
  return repo
}

const putKv = (db, ...keys) => store.tx(db, () => keys.forEach((k) => db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)').run(k, 'v')))
const stateFiles = (repo) => path.join(repo, '.planning', 'state')

test('dump: every table has a file, rows sorted by primary key, byte-identical whatever the insertion order', () => {
  const [a, b] = ['dump-a', 'dump-b'].map(dumpRepo)
  const dbA = store.openStore(a)
  const dbB = store.openStore(b)
  putKv(dbA, 'k2', 'k1')
  putKv(dbB, 'k1', 'k2')
  const text = fs.readFileSync(path.join(stateFiles(a), 'kv.jsonl'), 'utf-8')
  const withoutRev = (t) => t.trimEnd().split('\n').map((l) => ({ ...JSON.parse(l), rev: '' }))
  assert.deepEqual(withoutRev(text), withoutRev(fs.readFileSync(path.join(stateFiles(b), 'kv.jsonl'), 'utf-8')))
  assert.deepEqual(text.trimEnd().split('\n').map((l) => JSON.parse(l).key), ['k1', 'k2'])
  assert.deepEqual(fs.readdirSync(stateFiles(a)).sort(), store.dumpTables(dbA).map((t) => `${t}.jsonl`).sort())
  dbA.close()
  dbB.close()
})

test('dump: written inside the transaction, so a failing write rolls the store write back', () => {
  const repo = dumpRepo('dump-atomic')
  fs.writeFileSync(stateFiles(repo), 'not a dir')
  const db = store.openStore(repo)
  assert.throws(() => putKv(db, 'x'))
  fs.rmSync(stateFiles(repo))
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kv WHERE key = 'x'").get().n, 0)
  putKv(db, 'x')
  assert.match(fs.readFileSync(path.join(stateFiles(repo), 'kv.jsonl'), 'utf-8'), /"key":"x"/)
  db.close()
})

test('dump: a transaction that changes nothing, nested ones included, leaves every file untouched', () => {
  const repo = dumpRepo('dump-stable')
  const db = store.openStore(repo)
  putKv(db, 'a')
  const mtimes = () => fs.readdirSync(stateFiles(repo)).map((f) => fs.statSync(path.join(stateFiles(repo), f)).mtimeMs)
  const before = mtimes()
  store.tx(db, () => store.tx(db, () => 1))
  assert.deepEqual(mtimes(), before)
  db.close()
})
