const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawn, spawnSync } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { getHistory, appendEvent } = require('../../get-shit-done/bin/execution-log.js')

const TOOLS = path.resolve(__dirname, '../../get-shit-done/bin/gsd-tools.js')
let root

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' })

before(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-events-'))) })
after(() => fs.rmSync(root, { recursive: true, force: true }))

function makeRepo(name) {
  const dir = path.join(root, name)
  fs.mkdirSync(path.join(dir, '.planning'), { recursive: true })
  git(dir, 'init', '-q')
  git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')
  return dir
}

const parseJson = (text) => { try { return JSON.parse(text) } catch { return null } }

function run(dir, ...args) {
  const r = spawnSync(process.execPath, [TOOLS, ...args], { cwd: dir, encoding: 'utf-8' })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: parseJson(r.stdout) }
}

const runAsync = (dir, ...args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [TOOLS, ...args], { cwd: dir })
  let stdout = ''
  child.stdout.on('data', (d) => { stdout += d })
  child.on('close', (status) => resolve({ status, stdout, json: parseJson(stdout) }))
})

test('8 processes x 25 appends: 200 events, every (i, n) once; one process keeps its order', async () => {
  const dir = makeRepo('concurrent')
  run(dir, 'execution-log', 'event', '--type', 'seed')
  const procs = Array.from({ length: 8 }, (_, i) => (async () => {
    for (let n = 0; n < 25; n += 1) {
      const r = await runAsync(dir, 'execution-log', 'event', '--type', 't', '--data', JSON.stringify({ i, n }))
      assert.equal(r.status, 0)
    }
  })())
  await Promise.all(procs)
  const seen = getHistory(dir).filter((e) => e.type === 't').map((e) => `${e.i}:${e.n}`)
  assert.equal(seen.length, 200)
  assert.equal(new Set(seen).size, 200)
  const solo = makeRepo('ordered')
  ;[0, 1, 2].forEach((n) => run(solo, 'execution-log', 'event', '--type', 't', '--data', JSON.stringify({ n })))
  assert.deepEqual(getHistory(solo).map((e) => e.n), [0, 1, 2])
})

test('an event appended in a git worktree is in the history of the main checkout', () => {
  const dir = makeRepo('shared')
  const wt = path.join(root, 'shared-wt')
  git(dir, 'worktree', 'add', '-q', wt)
  fs.mkdirSync(path.join(wt, '.planning'), { recursive: true })
  assert.equal(run(wt, 'execution-log', 'event', '--type', 'from_worktree').status, 0)
  assert.deepEqual(getHistory(dir).map((e) => e.type), ['from_worktree'])
})

test('getHistory returns insertion order, the caller timestamp and every field', () => {
  const dir = makeRepo('order')
  appendEvent(dir, { type: 'b', timestamp: '2026-01-02T00:00:00.000Z', phase: '1', extra: { k: 1 } })
  appendEvent(dir, { type: 'a', timestamp: '2026-01-01T00:00:00.000Z' })
  assert.deepEqual(getHistory(dir), [
    { type: 'b', timestamp: '2026-01-02T00:00:00.000Z', phase: '1', extra: { k: 1 } },
    { type: 'a', timestamp: '2026-01-01T00:00:00.000Z' },
  ])
})

test('outside a git repo execution-log history exits 1 with NOT_A_GIT_REPO; inside git it answers', () => {
  const bare = path.join(root, 'no-git')
  fs.mkdirSync(bare)
  const out = run(bare, 'execution-log', 'history')
  assert.equal(out.status, 1)
  assert.match(out.json.error, /NOT_A_GIT_REPO/)
  assert.equal(run(makeRepo('in-git'), 'execution-log', 'history').status, 0)
})

test('migrate imports EXECUTION_LOG.md once and never over newer rows', () => {
  const dir = makeRepo('import')
  const lines = [1, 2, 3].map((n) => JSON.stringify({ type: 'old', n, timestamp: `2026-01-0${n}T00:00:00.000Z` }))
  fs.writeFileSync(path.join(dir, '.planning', 'EXECUTION_LOG.md'), `# Autonomous Roadmap Execution Log\n\n${lines.join('\n')}\n`)
  const first = run(dir, 'state', 'migrate')
  assert.equal(first.status, 0, first.stderr)
  assert.equal(first.json.counts.events, 3)
  appendEvent(dir, { type: 'new' })
  assert.equal(run(dir, 'state', 'migrate').status, 0)
  assert.deepEqual(getHistory(dir).map((e) => e.type), ['old', 'old', 'old', 'new'])
  const empty = makeRepo('import-none')
  assert.equal(run(empty, 'state', 'migrate').json.counts.events, 0)
})

const leases = (dir) => require('../../get-shit-done/bin/dispatch-lease.js').load(dir)
const begin = (dir, id, phase = '7') => ['dispatch', 'begin', '--phase', phase, '--role', 'executor', '--id', id]

test('2 concurrent executor begins in one phase: exactly one wins and one lease is open', async () => {
  const dir = makeRepo('lease-race')
  const [a, b] = await Promise.all([runAsync(dir, ...begin(dir, 'a')), runAsync(dir, ...begin(dir, 'b'))])
  assert.deepEqual([a.status, b.status].sort(), [0, 1])
  assert.equal(leases(dir).filter((l) => !l.end).length, 1)
})

test('a refused begin adds no dispatch_begin event and no lease; an accepted one adds one of each; another phase is accepted', () => {
  const dir = makeRepo('lease-atomic')
  assert.equal(run(dir, ...begin(dir, 'a')).status, 0)
  const wt = path.join(root, 'lease-atomic-wt')
  git(dir, 'worktree', 'add', '-q', wt)
  const refused = run(wt, ...begin(wt, 'b'))
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /already has an open executor lease/)
  assert.equal(leases(dir).length, 1)
  assert.deepEqual(getHistory(dir).filter((e) => e.type === 'dispatch_begin').map((e) => e.id), ['a'])
  assert.equal(run(wt, ...begin(wt, 'c', '8')).status, 0)
})

test('end --stale closes the lease with stale true and logs one dispatch_end stale true; a plain end logs stale false', () => {
  const dir = makeRepo('lease-stale')
  run(dir, ...begin(dir, 'a'))
  run(dir, ...begin(dir, 'z', '9'))
  assert.equal(run(dir, 'dispatch', 'end', '--stale', 'a', '--reason', 'dead').status, 0)
  assert.equal(run(dir, 'dispatch', 'end', '--id', 'z').status, 0)
  const ends = getHistory(dir).filter((e) => e.type === 'dispatch_end')
  assert.deepEqual(ends.map((e) => [e.id, e.stale]), [['a', true], ['z', false]])
  assert.equal(leases(dir).find((l) => l.id === 'a').closed, 'stale')
})
