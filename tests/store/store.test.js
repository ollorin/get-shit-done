const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')
const { test } = require('node:test')
const { resolveStorePath, openStore, tx, PHASE_STATUS, PLAN_STATUS, MILESTONE_STATUS, assertStatus } = require('../../lib/store/index.js')

const tmpDir = fs.mkdtempSync(path.join('/tmp', 'gsd-store-test-'))

function cleanup() {
  try { fs.rmSync(tmpDir, { recursive: true }) } catch {}
}

process.on('exit', cleanup)

test('resolveStorePath uses git common dir', () => {
  const cwd = tmpDir
  execSync('git init', { cwd, stdio: 'ignore' })
  execSync('git config user.email "test@test"', { cwd, stdio: 'ignore' })
  execSync('git config user.name "Test"', { cwd, stdio: 'ignore' })
  execSync('git commit --allow-empty -m "init"', { cwd, stdio: 'ignore' })

  const dbPath = resolveStorePath(cwd)
  if (!dbPath.includes('gsd-state.db') && !dbPath.includes('gsd/state.db')) {
    throw new Error('Expected path to contain gsd-state.db or gsd/state.db')
  }
  if (!fs.existsSync(path.dirname(dbPath))) {
    throw new Error('Parent directory not created')
  }
})

test('openStore enables WAL mode and busy_timeout', () => {
  const db = openStore(tmpDir)
  const journalMode = db.pragma('journal_mode', { simple: true })
  if (journalMode !== 'wal') {
    throw new Error(`Expected WAL mode, got ${journalMode}`)
  }
  const busyTimeout = db.pragma('busy_timeout', { simple: true })
  if (busyTimeout !== 5000) {
    throw new Error(`Expected busy_timeout 5000, got ${busyTimeout}`)
  }
  const foreignKeys = db.pragma('foreign_keys', { simple: true })
  if (foreignKeys !== 1) {
    throw new Error(`Expected foreign_keys ON, got ${foreignKeys}`)
  }
  db.close()
})

test('openStore creates schema when user_version=0', () => {
  const db = openStore(tmpDir)
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
  const tableNames = tables.map(t => t.name).sort()
  const expected = ['checkpoints', 'decisions', 'kv', 'leases', 'milestones', 'phases', 'plans', 'run_events', 'waivers', 'worktrees'].sort()
  if (JSON.stringify(tableNames) !== JSON.stringify(expected)) {
    throw new Error(`Tables mismatch. Got: ${tableNames.join(', ')}`)
  }
  const userVersion = db.pragma('user_version', { simple: true })
  if (userVersion !== 1) {
    throw new Error(`Expected user_version=1, got ${userVersion}`)
  }
  db.close()
})

test('tx rolls back on throw', () => {
  const db = openStore(tmpDir)
  try {
    tx(db, () => {
      db.prepare("INSERT INTO milestones (name, version, status) VALUES ('test', '1.0', 'active')").run()
      throw new Error('intentional rollback')
    })
  } catch (e) {
    if (e.message !== 'intentional rollback') throw e
  }
  const count = db.prepare("SELECT COUNT(*) as c FROM milestones WHERE name='test'").get().c
  if (count !== 0) {
    throw new Error(`Expected rollback to leave 0 rows, got ${count}`)
  }
  db.close()
})

test('assertStatus rejects synonym "done" with BAD_STATUS', () => {
  try {
    assertStatus('phase', 'done')
    throw new Error('Expected assertStatus to throw')
  } catch (e) {
    if (e.code !== 'BAD_STATUS') {
      throw new Error(`Expected BAD_STATUS code, got ${e.code}`)
    }
    if (!e.message.includes('Invalid phase status: done')) {
      throw new Error(`Wrong message: ${e.message}`)
    }
  }
})

test('assertStatus accepts valid status', () => {
  assertStatus('phase', 'pending')
  assertStatus('phase', 'completed')
  assertStatus('plan', 'in_progress')
  assertStatus('plan', 'failed')
  assertStatus('milestone', 'draft')
  assertStatus('milestone', 'archived')
})

test('shared database across two worktrees', () => {
  const repo = path.join(tmpDir, 'shared-repo')
  fs.mkdirSync(repo, { recursive: true })
  execSync('git init', { cwd: repo, stdio: 'ignore' })
  execSync('git config user.email "test@test"', { cwd: repo, stdio: 'ignore' })
  execSync('git config user.name "Test"', { cwd: repo, stdio: 'ignore' })
  execSync('git commit --allow-empty -m "init"', { cwd: repo, stdio: 'ignore' })

  const wt1 = path.join(tmpDir, 'wt1')
  const wt2 = path.join(tmpDir, 'wt2')
  execSync(`git worktree add "${wt1}"`, { cwd: repo, stdio: 'ignore' })
  execSync(`git worktree add "${wt2}"`, { cwd: repo, stdio: 'ignore' })

  const db1 = openStore(wt1)
  const db2 = openStore(wt2)

  db1.prepare("INSERT INTO milestones (name, version, status) VALUES ('shared-milestone', '1.0', 'active')").run()
  db1.close()

  const count = db2.prepare("SELECT COUNT(*) as c FROM milestones WHERE name='shared-milestone'").get().c
  if (count !== 1) {
    throw new Error(`Expected 1 row from other worktree, got ${count}`)
  }
  db2.close()
})

test('8 child processes x 50 updates, no SQLITE_BUSY', () => {
  const cwd = path.join(tmpDir, 'concurrency-test')
  fs.mkdirSync(cwd, { recursive: true })
  execSync('git init', { cwd, stdio: 'ignore' })
  execSync('git config user.email "test@test"', { cwd, stdio: 'ignore' })
  execSync('git config user.name "Test"', { cwd: cwd, stdio: 'ignore' })
  execSync('git commit --allow-empty -m "init"', { cwd: cwd, stdio: 'ignore' })

  const workers = 8
  const updatesPerWorker = 50
  const workerScript = path.join(tmpDir, 'worker.js')
  const storePath = path.join(process.cwd(), 'lib/store/index.js')

  // Write worker script as a file to avoid shell escaping issues
  fs.writeFileSync(workerScript, `
    const { openStore, tx } = require('${storePath.replace(/\\/g, '\\\\')}');
    const cwd = '${cwd.replace(/\\/g, '\\\\')}';
    const db = openStore(cwd);
    for (let j = 0; j < ${updatesPerWorker}; j++) {
      tx(db, () => {
        db.prepare("INSERT INTO milestones (name, version, status) VALUES (?, ?, ?)").run('worker-' + process.pid + '-' + j, '1.0', 'active');
      });
    }
    db.close();
    console.log('worker ' + process.pid + ' done');
  `)

  for (let i = 0; i < workers; i++) {
    execSync(`node "${workerScript}"`, { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] })
  }

  const db = openStore(cwd)
  const count = db.prepare("SELECT COUNT(*) as c FROM milestones").get().c
  if (count !== workers * updatesPerWorker) {
    throw new Error('Expected ' + (workers * updatesPerWorker) + ' rows, got ' + count)
  }
  db.close()
})