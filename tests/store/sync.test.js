const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawn, spawnSync } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const store = require('../../get-shit-done/bin/state-store.js')
const { insertEvent, readEvents } = require('../../get-shit-done/bin/execution-log.js')

const TOOLS = path.resolve(__dirname, '../../get-shit-done/bin/gsd-tools.js')
const STORE_JS = path.resolve(__dirname, '../../get-shit-done/bin/state-store.js')
let root

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] })
const gsd = (cwd, ...args) => spawnSync(process.execPath, [TOOLS, ...args], { cwd, encoding: 'utf-8' })
const stateDir = (dir) => path.join(dir, '.planning', 'state')
const kvFile = (dir) => path.join(stateDir(dir), 'kv.jsonl')
const dumpFiles = (dir) => Object.fromEntries(fs.readdirSync(stateDir(dir)).sort().map((f) => [f, fs.readFileSync(path.join(stateDir(dir), f), 'utf-8')]))

function makeRepo(name) {
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, '.planning'), { recursive: true })
  git(dir, 'init', '-q')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init')
  return dir
}

const withDb = (dir, fn) => {
  const db = store.openStore(dir)
  try { return fn(db) } finally { db.close() }
}
const putKv = (dir, key, value) => withDb(dir, (db) => store.tx(db, () => db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)))
const kvOf = (dir) => withDb(dir, (db) => Object.fromEntries(db.prepare('SELECT key, value FROM kv ORDER BY key').all().map((r) => [r.key, r.value])))
const commitDump = (dir, msg) => { git(dir, 'add', '-f', '.planning'); git(dir, 'commit', '-q', '-m', msg) }
const deleteStore = (dir) => ['', '-wal', '-shm'].forEach((s) => fs.rmSync(store.resolveStorePath(dir) + s, { force: true }))
const openChild = (dir) => new Promise((resolve) => {
  const child = spawn(process.execPath, ['-e', `require(${JSON.stringify(STORE_JS)}).openStore(${JSON.stringify(dir)}).close()`], { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (d) => { stderr += d })
  child.on('close', (code) => resolve({ code, stderr }))
})

before(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-sync-'))) })
after(() => fs.rmSync(root, { recursive: true, force: true }))

test('upgrade from v1.16.0: v5 keeps every row, versions legacy rows, moves leases to local_kv; a second open changes nothing', () => {
  const dir = makeRepo('upgrade')
  const raw = new Database(store.resolveStorePath(dir))
  store.MIGRATIONS.slice(0, 4).forEach((m) => raw.exec(m))
  raw.pragma('user_version = 4')
  raw.exec(`INSERT INTO milestones (id, name, version, status) VALUES (1, 'M', 'v1', 'active');
    INSERT INTO phases (id, milestone_id, name, goal, status) VALUES ('01', 1, 'P', 'g', 'pending');
    INSERT INTO plans (id, phase_id, name, objective, status) VALUES ('01-01', '01', 'n', 'o', 'pending');
    INSERT INTO decisions (id, kind, source, question, answer, reversibility) VALUES ('D-1', 'decision', 's', 'q', 'a', 'cheap');
    INSERT INTO kv (key, value) VALUES ('leases', '[]'), ('field:x', '1')`)
  fs.mkdirSync(stateDir(dir))
  ;['milestones', 'phases', 'plans', 'decisions', 'kv', 'run_events', 'state_items'].forEach((t) => {
    fs.writeFileSync(path.join(stateDir(dir), `${t}.jsonl`), raw.prepare(`SELECT * FROM ${t}`).all().map((r) => `${JSON.stringify(r)}\n`).join(''))
  })
  raw.close()
  const snapshot = (db) => ['milestones', 'phases', 'plans', 'decisions', 'kv', 'local_kv'].map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all()))
  const first = withDb(dir, (db) => {
    assert.equal(db.pragma('user_version', { simple: true }), 6)
    assert.deepEqual(['milestones', 'phases', 'plans', 'decisions', 'kv'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n), [1, 1, 1, 1, 1])
    ;['milestones', 'phases', 'plans', 'decisions', 'kv'].forEach((t) => assert.match(db.prepare(`SELECT rev FROM ${t}`).get().rev, /^000000000000[0-9a-f]{12}$/))
    assert.equal(db.prepare("SELECT value FROM local_kv WHERE key = 'leases'").get().value, '[]')
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kv WHERE key = 'leases'").get().n, 0)
    assert.deepEqual(db.pragma('foreign_key_check'), [])
    return snapshot(db)
  })
  const dumped = dumpFiles(dir)
  assert.ok(!dumped['kv.jsonl'].includes('leases'))
  assert.deepEqual(withDb(dir, snapshot), first)
  assert.deepEqual(dumpFiles(dir), dumped)
})

test('rev chain: every change adds the replaced rev to prev; an explicit rev is kept', () => {
  const dir = makeRepo('chain')
  const row = (db) => db.prepare("SELECT rev, prev FROM kv WHERE key = 'a'").get()
  const revs = withDb(dir, (db) => {
    const write = (v) => store.tx(db, () => db.prepare("INSERT INTO kv (key, value) VALUES ('a', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(v))
    write('1'); const r0 = row(db)
    write('2'); const r1 = row(db)
    write('3'); const r2 = row(db)
    store.tx(db, () => db.prepare("INSERT INTO kv (key, value, rev) VALUES ('b', 'v', 'fixed')").run())
    return { r0, r1, r2, b: db.prepare("SELECT rev FROM kv WHERE key = 'b'").get().rev }
  })
  assert.equal(revs.r0.prev, '')
  assert.deepEqual(revs.r1.prev.split(' '), [revs.r0.rev])
  assert.equal(revs.r2.prev, `${revs.r0.rev} ${revs.r1.rev}`)
  assert.equal(revs.b, 'fixed')
})

test('prev keeps at most the last 100 revs; a stale version past the cap is a reported conflict, never a silent loss', () => {
  const dir = makeRepo('prev-cap')
  const row = () => withDb(dir, (db) => db.prepare("SELECT rev, prev FROM kv WHERE key = 'a'").get())
  putKv(dir, 'a', 'v0')
  const base = row()
  Array.from({ length: 150 }, (_, i) => putKv(dir, 'a', `v${i + 1}`))
  const head = row()
  const revs = head.prev.split(' ')
  assert.equal(revs.length, 100)
  assert.ok(!revs.includes(base.rev), 'the oldest rev fell off')
  fs.appendFileSync(kvFile(dir), `${JSON.stringify({ key: 'a', value: 'v0', rev: base.rev, prev: '' })}\n`)
  const conflicts = withDb(dir, (db) => store.listConflicts(db).filter((c) => c.key === 'a'))
  assert.deepEqual(conflicts.map((c) => c.versions.map((v) => v.rev).sort()), [[base.rev, head.rev].sort()])
})

test('event ids are distinct 24-char strings read back in call order after an old integer id; two processes mint different ids', () => {
  const dir = makeRepo('events')
  const types = withDb(dir, (db) => {
    store.tx(db, () => {
      db.prepare("INSERT INTO run_events (id, event_type) VALUES (1, 'old')").run()
      for (let i = 0; i < 20; i++) insertEvent(db, { type: `t${i}` })
    })
    const ids = db.prepare('SELECT id FROM run_events WHERE id <> 1').all().map((r) => r.id)
    assert.equal(new Set(ids).size, 20)
    assert.ok(ids.every((id) => /^[0-9a-f]{24}$/.test(id)))
    return readEvents(db).map((e) => e.type)
  })
  assert.deepEqual(types, ['old', ...Array.from({ length: 20 }, (_, i) => `t${i}`)])
  const mint = () => spawnSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(STORE_JS)}).newId())`], { encoding: 'utf-8' }).stdout
  assert.notEqual(mint(), mint())
})

test('no dump file holds a lease, a worktree registry row or a pid; the lease sits in local_kv', () => {
  const dir = makeRepo('local')
  assert.equal(gsd(dir, 'dispatch', 'begin', '--phase', '7', '--role', 'research', '--id', 'lease-probe').status, 0)
  assert.equal(gsd(dir, 'dispatch', 'end', '--id', 'lease-probe').status, 0)
  const added = gsd(dir, 'worktree', 'add', '--phase', '8')
  assert.equal(added.status, 0, added.stdout)
  const files = dumpFiles(dir)
  assert.equal(files['worktrees.jsonl'], undefined)
  assert.equal(files['local_kv.jsonl'], undefined)
  const text = Object.values(files).join('\n')
  ;['leases', '"owner"', 'owner_pid'].forEach((needle) => assert.ok(!text.includes(needle), needle))
  ;[dir, fs.realpathSync(dir)].forEach((machinePath) => assert.ok(!files['run_events.jsonl'].includes(machinePath), 'run_events.jsonl names a machine path'))
  assert.match(files['run_events.jsonl'], /worktree_add/)
  assert.match(withDb(dir, (db) => db.prepare("SELECT value FROM local_kv WHERE key = 'leases'").get().value), /lease-probe/)
})

test('pull then write: a write after a pull keeps the teammate rows; without the pull the dump holds only the local row', () => {
  const a = makeRepo('pull-a')
  putKv(a, 'seed', '0')
  commitDump(a, 'seed')
  const b = path.join(root, 'pull-b')
  git(root, 'clone', '-q', a, b)
  putKv(a, 'a1', '1')
  commitDump(a, 'a1')
  putKv(b, 'b1', '1')
  assert.deepEqual(Object.keys(kvOf(b)), ['b1', 'seed'])
  commitDump(b, 'b1')
  git(b, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'HEAD')
  putKv(b, 'b2', '2')
  assert.deepEqual(Object.keys(kvOf(b)), ['a1', 'b1', 'b2', 'seed'])
  assert.deepEqual(fs.readFileSync(kvFile(b), 'utf-8').trimEnd().split('\n').map((l) => JSON.parse(l).key), ['a1', 'b1', 'b2', 'seed'])
})

test('an empty store imports the dump on open, byte for byte; an existing store opens unchanged', () => {
  const dir = makeRepo('empty-import')
  putKv(dir, 'k', 'v')
  const before = dumpFiles(dir)
  deleteStore(dir)
  assert.deepEqual(kvOf(dir), { k: 'v' })
  assert.deepEqual(dumpFiles(dir), before)
  assert.deepEqual(kvOf(dir), { k: 'v' })
  assert.deepEqual(dumpFiles(dir), before)
})

test('checkout an old commit and back: the newer store row survives the older dump and nothing conflicts', () => {
  const dir = makeRepo('checkout')
  putKv(dir, 'k', '1')
  commitDump(dir, 'c1')
  const c1 = git(dir, 'rev-parse', 'HEAD').trim()
  putKv(dir, 'k', '2')
  commitDump(dir, 'c2')
  const c2 = git(dir, 'rev-parse', 'HEAD').trim()
  git(dir, 'checkout', '-q', c1)
  assert.equal(kvOf(dir).k, '2')
  git(dir, 'checkout', '-q', c2)
  putKv(dir, 'z', '1')
  const lines = fs.readFileSync(kvFile(dir), 'utf-8').trimEnd().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(lines.map((l) => [l.key, l.value]), [['k', '2'], ['z', '1']])
  assert.equal(withDb(dir, (db) => db.prepare('SELECT COUNT(*) AS n FROM conflicts').get().n), 0)
})

test('a worktree at an older commit writes the newest row of the shared store and no conflict', () => {
  const dir = makeRepo('ages')
  putKv(dir, 'k', '0')
  commitDump(dir, 'base')
  const wt = path.join(root, 'ages-wt')
  git(dir, 'worktree', 'add', '-q', wt)
  putKv(dir, 'k', '1')
  putKv(dir, 'k', '2')
  commitDump(dir, 'newer')
  putKv(wt, 'w', '1')
  const lines = fs.readFileSync(kvFile(wt), 'utf-8').trimEnd().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(lines.map((l) => [l.key, l.value]), [['k', '2'], ['w', '1']])
  assert.equal(withDb(wt, (db) => db.prepare('SELECT COUNT(*) AS n FROM conflicts').get().n), 0)
})

const refuses = (dir, file, text, code) => {
  putKv(dir, 'keep', '1')
  const files = dumpFiles(dir)
  fs.writeFileSync(path.join(stateDir(dir), file), text)
  const rowsOf = () => { const db = new Database(store.resolveStorePath(dir)); try { return JSON.stringify(db.prepare('SELECT * FROM kv').all()) } finally { db.close() } }
  const rows = rowsOf()
  assert.throws(() => store.openStore(dir), (e) => e.code === code && new RegExp(`${file.replace('.', '\\.')}:\\d+`).test(e.message))
  assert.equal(rowsOf(), rows)
  assert.equal(fs.readFileSync(path.join(stateDir(dir), file), 'utf-8'), text)
  fs.writeFileSync(path.join(stateDir(dir), file), files[file])
  assert.doesNotThrow(() => store.openStore(dir).close())
}

test('a corrupt line refuses on open naming file:line; the clean file opens again', () => {
  const dir = makeRepo('corrupt')
  putKv(dir, 'keep', '1')
  refuses(dir, 'kv.jsonl', `${fs.readFileSync(kvFile(dir), 'utf-8')}{not json\n`, 'DUMP_CORRUPT')
  const self = 'a'.repeat(24)
  refuses(dir, 'kv.jsonl', `${fs.readFileSync(kvFile(dir), 'utf-8')}${JSON.stringify({ key: 'self', value: '1', rev: self, prev: self })}\n`, 'DUMP_TORN')
  assert.equal(gsd(dir, 'dispatch', 'begin', '--phase', '7', '--role', 'research', '--id', 'ok').status, 0)
  fs.appendFileSync(kvFile(dir), '{not json\n')
  const bad = gsd(dir, 'dispatch', 'begin', '--phase', '7', '--role', 'research', '--id', 'bad')
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /DUMP_CORRUPT: kv\.jsonl:\d+/)
})

test('a line with an unknown column refuses; known columns import', () => {
  const dir = makeRepo('column')
  putKv(dir, 'keep', '1')
  refuses(dir, 'kv.jsonl', `${fs.readFileSync(kvFile(dir), 'utf-8')}{"key":"x","value":"1","bogus":1}\n`, 'DUMP_CORRUPT')
})

test('a plans line whose phase is missing is a torn dump; a consistent dump imports', () => {
  const dir = makeRepo('torn')
  putKv(dir, 'keep', '1')
  const torn = { id: '99-01', phase_id: '99', name: 'n', objective: 'o', wave: 1, status: 'pending', depends_on: '[]', files_modified: '[]', created_at: 'x', updated_at: 'x' }
  refuses(dir, 'plans.jsonl', `${JSON.stringify(torn)}\n`, 'DUMP_TORN')
})

test('a refused import writes nothing: a tx throws, rows and every dump file stay as they were', () => {
  const dir = makeRepo('refuse-write')
  const db = store.openStore(dir)
  store.tx(db, () => db.prepare("INSERT INTO kv (key, value) VALUES ('keep', '1')").run())
  const files = dumpFiles(dir)
  const hash = db.prepare("SELECT value FROM local_kv WHERE key LIKE 'dump:%'").get().value
  fs.appendFileSync(kvFile(dir), '{not json\n')
  const corrupted = dumpFiles(dir)
  assert.throws(() => store.tx(db, () => db.prepare("INSERT INTO kv (key, value) VALUES ('late', '1')").run()), (e) => e.code === 'DUMP_CORRUPT')
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM kv WHERE key = 'late'").get().n, 0)
  assert.equal(db.prepare("SELECT value FROM local_kv WHERE key LIKE 'dump:%'").get().value, hash)
  assert.deepEqual(dumpFiles(dir), corrupted)
  assert.notDeepEqual(corrupted, files)
  db.close()
})

test('an unreadable dump file refuses naming the file and writes nothing', (t) => {
  const dir = makeRepo('unreadable')
  putKv(dir, 'keep', '1')
  fs.chmodSync(kvFile(dir), 0o000)
  t.after(() => fs.chmodSync(kvFile(dir), 0o644))
  if (process.getuid && process.getuid() === 0) return t.skip('root reads a mode 000 file')
  assert.throws(() => store.openStore(dir), (e) => e.code === 'DUMP_UNREADABLE' && e.message === 'kv.jsonl')
  fs.chmodSync(kvFile(dir), 0o644)
  assert.doesNotThrow(() => store.openStore(dir).close())
})

test('two heads: the newer rev is applied, the other is kept in the conflicts table and in the dump; a one-sided edit makes no conflict', async () => {
  const a = makeRepo('heads-a')
  putKv(a, 'k', '0')
  putKv(a, 'other', '0')
  commitDump(a, 'base')
  const b = path.join(root, 'heads-b')
  git(root, 'clone', '-q', a, b)
  putKv(a, 'k', 'from-a')
  commitDump(a, 'a edit')
  putKv(b, 'k', 'from-b')
  putKv(b, 'other', 'one-sided')
  commitDump(b, 'b edit')
  git(a, 'pull', '-q', '--no-rebase', '--no-edit', b, 'HEAD')
  const opened = await openChild(a)
  assert.equal(opened.code, 0)
  assert.match(opened.stderr, /^GSD: 1 conflict\(s\) in \.planning\/state; list them with gsd-tools state conflicts$/m)
  const bRev = withDb(b, (db) => db.prepare("SELECT rev FROM kv WHERE key = 'k'").get().rev)
  const aRev = JSON.parse(git(a, 'show', 'HEAD^1:.planning/state/kv.jsonl').split('\n').find((l) => l.includes('"k"'))).rev
  const winner = bRev > aRev ? 'from-b' : 'from-a'
  assert.equal(kvOf(a).k, winner)
  assert.equal(kvOf(a).other, 'one-sided')
  assert.equal(withDb(a, (db) => db.prepare('SELECT COUNT(*) AS n FROM conflicts').get().n), 1)
  putKv(a, 'z', '1')
  const values = fs.readFileSync(kvFile(a), 'utf-8').trimEnd().split('\n').map((l) => JSON.parse(l)).filter((l) => l.key === 'k').map((l) => l.value).sort()
  assert.deepEqual(values, ['from-a', 'from-b'])
  const quiet = await openChild(a)
  assert.equal(quiet.stderr.includes('conflict'), false)
})

test('two processes opening the same changed dump at once both succeed and the store equals one import', async () => {
  const dir = makeRepo('concurrent')
  for (let i = 0; i < 50; i++) putKv(dir, `k${String(i).padStart(2, '0')}`, 'v')
  const before = dumpFiles(dir)
  deleteStore(dir)
  const results = await Promise.all([openChild(dir), openChild(dir)])
  assert.deepEqual(results.map((r) => r.code), [0, 0])
  assert.equal(Object.keys(kvOf(dir)).length, 50)
  assert.deepEqual(dumpFiles(dir), before)
})

test('an identical kv write leaves rev and dump bytes unchanged', () => {
  const dir = makeRepo('identical-write')
  putKv(dir, 'k', 'v')
  const rev = () => withDb(dir, (db) => db.prepare("SELECT rev FROM kv WHERE key = 'k'").get().rev)
  const [revBefore, bytesBefore] = [rev(), dumpFiles(dir)]
  putKv(dir, 'k', 'v')
  assert.equal(rev(), revBefore)
  assert.deepEqual(dumpFiles(dir), bytesBefore)
  putKv(dir, 'k', 'w')
  assert.notEqual(rev(), revBefore)
})

test('an unchanged dump of 10,000 rows is detected by its hash: fastest of 9 opens under 200 ms; a changed dump imports', () => {
  const dir = makeRepo('cost')
  withDb(dir, (db) => store.tx(db, () => {
    const put = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)')
    for (let i = 0; i < 10000; i++) put.run(`key-${i}`, 'value')
  }))
  store.openStore(dir).close()
  const times = Array.from({ length: 9 }, () => {
    const t0 = process.cpuUsage()
    store.openStore(dir).close()
    const { user, system } = process.cpuUsage(t0)
    return (user + system) / 1e3
  }).sort((x, y) => x - y)
  // The bound is the cost of the hash check, measured as process CPU time after one warm-up open: descheduling on a loaded runner adds wall time but no CPU time.
  assert.ok(times[0] < 50, `fastest of 9 (cpu): ${times[0]} ms`)
  fs.appendFileSync(kvFile(dir), `${JSON.stringify({ key: 'late', value: '1', rev: 'x', prev: '' })}\n`)
  assert.equal(kvOf(dir).late, '1')
})

test('an unchanged dump is not read on open; a changed one is read and imported', () => {
  const dir = makeRepo('stat-fast-path')
  putKv(dir, 'k', '1')
  store.openStore(dir).close()
  const realRead = fs.readFileSync
  const reads = []
  fs.readFileSync = (file, ...rest) => { if (String(file).includes(`${path.sep}state${path.sep}`)) reads.push(String(file)); return realRead(file, ...rest) }
  try {
    store.openStore(dir).close()
    assert.deepEqual(reads, [])
    fs.appendFileSync(kvFile(dir), `${JSON.stringify({ key: 'late', value: '2', rev: 'b'.repeat(24), prev: '' })}\n`)
    store.openStore(dir).close()
    assert.ok(reads.length > 0)
  } finally { fs.readFileSync = realRead }
  assert.equal(kvOf(dir).late, '2')
})
