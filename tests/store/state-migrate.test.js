const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawnSync } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const Database = require('better-sqlite3')
const store = require('../../get-shit-done/bin/state-store.js')

const TOOLS = path.resolve(__dirname, '../../get-shit-done/bin/gsd-tools.js')
let root

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'ignore' })

function makeRepo(name) {
  const dir = path.join(root, name)
  fs.mkdirSync(dir)
  git(dir, 'init', '-q')
  git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init')
  return dir
}

const STATE_MD = [
  '# Project State', '',
  '## Current Position', '',
  'Phase: 08 of 09 (Beta)', 'Plan: 1 of 2', 'Status: executing', '',
  '## Session Continuity', '',
  'Last activity: 2026-12-17', '',
  '## Decisions', '',
  '- Use SQLite for state', '- Keep markdown views', '',
  '## Blockers', '',
  'None', '',
  '## Performance Metrics', '',
  '| Plan | Duration | Tasks | Files |', '|------|----------|-------|-------|',
  '| 07-01 | 3 min | 2 tasks | 4 files |', '',
].join('\n')

const ROADMAP_MD = [
  '# Roadmap', '',
  '## v1.0 Fixture', '',
  '- [x] Phase 07: Alpha (shipped)',
  '- [ ] Phase 08: Beta', '',
  '### Phase 07: Alpha (shipped)', '',
  '**Goal:** first', '**Depends on:** None', '',
  '### Phase 08: Beta', '',
  '**Goal:** second', '**Depends on:** Phase 07', '',
  '## v1.1 Second', '',
  '### Phase 09: Gamma', '',
  '**Goal:** third', '**Depends on:** Phase 08', '',
].join('\n')

const DECISION_LINES = [
  { id: 'D-1', ts: '2026-12-01T00:00:00Z', kind: 'decision', status: 'binding', phases: ['07'], source: 'owner', question: 'Store?', answer: 'SQLite', reversibility: 'cheap' },
  { id: 'A-2', ts: '2026-12-02T00:00:00Z', kind: 'assumption', status: 'open', phases: ['08'], source: 'plan-check', question: 'Views?', default: 'yes', reversibility: 'cheap' },
]

function writeFixture(dir) {
  const planning = path.join(dir, '.planning')
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(planning, rel)), { recursive: true })
    fs.writeFileSync(path.join(planning, rel), text)
  }
  write('STATE.md', STATE_MD)
  write('ROADMAP.md', ROADMAP_MD)
  write('DECISIONS.jsonl', DECISION_LINES.map((r) => JSON.stringify(r)).join('\n') + '\n')
  write('phases/07-alpha/07-01-PLAN.md', '---\nwave: 1\ndepends_on: []\nfiles_modified: []\n---\n# plan\n')
  write('phases/07-alpha/07-01-SUMMARY.md', '# done\n')
  write('phases/08-beta/08-01-PLAN.md', '---\nwave: 2\ndepends_on: ["08-00"]\nfiles_modified: []\n---\n# plan\n')
  write('phases/08-beta/08-VERIFICATION.md', '---\nstatus: gaps_found\n---\n# verification\n')
  return dir
}

function migrate(dir) {
  const r = spawnSync(process.execPath, [TOOLS, 'state', 'migrate'], { cwd: dir, encoding: 'utf-8' })
  return { status: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr }
}

// Re-migrating stamps updated_at with the clock and re-inserts the rows it replaces (new rev, new item id), so the comparison leaves those columns out.
const withoutClock = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !/_at$|^(rev|prev)$/.test(k)))

function dump(dir) {
  const db = store.openStore(dir)
  try {
    return ['phases', 'plans', 'decisions', 'kv', 'state_items']
      .map((t) => JSON.stringify(db.prepare(t === 'state_items' ? 'SELECT list, text, status FROM state_items ORDER BY id' : `SELECT * FROM ${t} ORDER BY 1`).all().map(withoutClock)))
      .join('\n')
  } finally {
    db.close()
  }
}

before(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-migrate-'))) })
after(() => fs.rmSync(root, { recursive: true, force: true }))

test('fresh import reports store counts and phase statuses; a second run leaves every table identical', () => {
  const dir = writeFixture(makeRepo('fresh'))
  const first = migrate(dir)
  assert.equal(first.status, 0, first.stderr)
  assert.equal(first.json.migrated, true)
  assert.deepEqual(first.json.counts, { milestones: 2, phases: 3, plans: 2, decisions: 2, fields: 4, items: 3, events: 0, waivers: 0, outcomes: 1 })

  const db = store.openStore(dir)
  const phaseRow = (id) => db.prepare('SELECT status, depends_on FROM phases WHERE id = ?').get(id)
  assert.equal(phaseRow('07').status, 'completed')
  assert.equal(phaseRow('08').status, 'gaps_found')
  assert.equal(phaseRow('09').status, 'pending')
  assert.deepEqual(JSON.parse(phaseRow('08').depends_on), ['07'])
  assert.equal(db.prepare("SELECT version FROM milestones WHERE status = 'active'").get().version, 'v1.0')
  db.close()

  const before = dump(dir)
  const second = migrate(dir)
  assert.equal(second.status, 0)
  assert.deepEqual(second.json.counts, first.json.counts)
  assert.equal(dump(dir), before)
  assert.ok(before.includes('"view:STATE.md"'), 'the STATE.md template is stored')
})

test('an unparseable DECISIONS.jsonl line refuses with the file named and writes nothing; the fixed file migrates', () => {
  const dir = writeFixture(makeRepo('bad-jsonl'))
  const planning = path.join(dir, '.planning', 'DECISIONS.jsonl')
  fs.writeFileSync(planning, `${JSON.stringify(DECISION_LINES[0])}\n{not json\n`)
  const refused = migrate(dir)
  assert.equal(refused.status, 1)
  assert.match(refused.json.error, /^\.planning\/DECISIONS\.jsonl: /)
  const db = store.openStore(dir)
  assert.equal(db.pragma('user_version', { simple: true }), 6)
  for (const t of ['milestones', 'phases', 'plans', 'decisions', 'kv', 'state_items']) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, `${t} must stay empty`)
  }
  db.close()

  fs.writeFileSync(planning, DECISION_LINES.map((r) => JSON.stringify(r)).join('\n') + '\n')
  assert.equal(migrate(dir).status, 0)
})

test('a STATE.md with conflict markers refuses and imports nothing', () => {
  const dir = writeFixture(makeRepo('conflict'))
  fs.writeFileSync(path.join(dir, '.planning', 'STATE.md'), `${STATE_MD}\n<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> branch\n`)
  const refused = migrate(dir)
  assert.equal(refused.status, 1)
  assert.match(refused.json.error, /^\.planning\/STATE\.md: /)
  const db = store.openStore(dir)
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM kv`).get().n, 0)
  db.close()
})

const getState = (dir) => spawnSync(process.execPath, [TOOLS, 'state', 'get'], { cwd: dir, encoding: 'utf-8' })

test('rendered views rebuild a deleted store: migrate imports the view and state get is unchanged', () => {
  const dir = writeFixture(makeRepo('view'))
  assert.equal(migrate(dir).status, 0)
  const render = spawnSync(process.execPath, [TOOLS, 'state', 'render'], { cwd: dir, encoding: 'utf-8' })
  assert.equal(render.status, 0, render.stderr)
  const before = getState(dir)
  assert.equal(before.status, 0)
  fs.rmSync(store.resolveStorePath(dir), { force: true })
  const rebuilt = migrate(dir)
  assert.equal(rebuilt.status, 0, rebuilt.stderr)
  assert.deepEqual(rebuilt.json.counts, { milestones: 2, phases: 3, plans: 2, decisions: 2, fields: 4, items: 3, events: 0, waivers: 0, outcomes: 1 })
  assert.equal(getState(dir).stdout, before.stdout)
})

test('migrate, render, migrate leaves the active milestone active', () => {
  const dir = writeFixture(makeRepo('view-milestone'))
  const active = () => {
    const db = store.openStore(dir)
    try { return db.prepare("SELECT version, status FROM milestones ORDER BY id").all() } finally { db.close() }
  }
  migrate(dir)
  const before = active()
  assert.deepEqual(before.filter((m) => m.status === 'active').map((m) => m.version), ['v1.0'])
  spawnSync(process.execPath, [TOOLS, 'state', 'render'], { cwd: dir, encoding: 'utf-8' })
  assert.equal(migrate(dir).status, 0)
  assert.deepEqual(active(), before)
})

test('outside a git repository the migrate refuses with NOT_A_GIT_REPO', () => {
  const plain = path.join(root, 'plain')
  fs.mkdirSync(plain)
  writeFixture(plain)
  const result = migrate(plain)
  assert.equal(result.status, 1)
  assert.match(result.json.error, /^NOT_A_GIT_REPO: /)
  assert.equal(fs.existsSync(path.join(plain, '.git')), false)
})

function render(dir) {
  const r = spawnSync(process.execPath, [TOOLS, 'state', 'render'], { cwd: dir, encoding: 'utf-8' })
  return { status: r.status, json: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr }
}

const MARKER = '<!-- generated by gsd-tools state render from the GSD store; do not edit -->'
const readPlanning = (dir, name) => fs.readFileSync(path.join(dir, '.planning', name), 'utf-8')

test('migrate then render reproduces STATE.md and ROADMAP.md below the marker line', () => {
  const dir = writeFixture(makeRepo('round-trip'))
  assert.equal(migrate(dir).status, 0)
  const result = render(dir)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.json.rendered, ['.planning/STATE.md', '.planning/ROADMAP.md', '.planning/DECISIONS.md'])
  const state = readPlanning(dir, 'STATE.md')
  assert.equal(state.split('\n')[0], MARKER)
  assert.equal(state.slice(MARKER.length + 1), STATE_MD)
  assert.equal(readPlanning(dir, 'ROADMAP.md').slice(MARKER.length + 1), ROADMAP_MD)
})

test('a phase status change in the store moves the ROADMAP checkbox and no other line', () => {
  const dir = writeFixture(makeRepo('checkbox'))
  assert.equal(migrate(dir).status, 0)
  render(dir)
  assert.ok(readPlanning(dir, 'ROADMAP.md').includes('- [ ] Phase 08: Beta'))
  const db = store.openStore(dir)
  db.prepare("UPDATE phases SET status = 'completed' WHERE id = '08'").run()
  db.close()
  assert.equal(render(dir).status, 0)
  const after = readPlanning(dir, 'ROADMAP.md').split('\n')
  assert.ok(after.includes('- [x] Phase 08: Beta'))
  assert.deepEqual(after.filter((l) => l.startsWith('- [')), ['- [x] Phase 07: Alpha (shipped)', '- [x] Phase 08: Beta'])
})

test('a field value that looks like a placeholder renders literally', () => {
  const dir = writeFixture(makeRepo('placeholder'))
  const state = STATE_MD.replace('Status: executing', 'Status: {{list:blockers}}')
  fs.writeFileSync(path.join(dir, '.planning', 'STATE.md'), state)
  assert.equal(migrate(dir).status, 0)
  assert.equal(render(dir).status, 0)
  assert.ok(readPlanning(dir, 'STATE.md').includes('Status: {{list:blockers}}\n'))
})

test('DECISIONS.md is generated, marked, and holds each decision id', () => {
  const dir = writeFixture(makeRepo('decisions'))
  assert.equal(migrate(dir).status, 0)
  assert.equal(render(dir).status, 0)
  const text = readPlanning(dir, 'DECISIONS.md')
  assert.equal(text.split('\n')[0], MARKER)
  for (const r of DECISION_LINES) assert.ok(text.includes(`| ${r.id} |`), `missing ${r.id}`)
})

const gsd = (dir, ...args) => spawnSync(process.execPath, [TOOLS, ...args], { cwd: dir, encoding: 'utf-8' })
const stateDir = (dir) => path.join(dir, '.planning', 'state')
const dumpFiles = (dir) => Object.fromEntries(fs.readdirSync(stateDir(dir)).map((f) => [f, fs.readFileSync(path.join(stateDir(dir), f), 'utf-8')]))
const deleteStore = (dir) => ['', '-wal', '-shm'].forEach((s) => fs.rmSync(store.resolveStorePath(dir) + s, { force: true }))
const rowCounts = (dir) => {
  const db = store.openStore(dir)
  try { return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name).map((t) => db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n) } finally { db.close() }
}

// A migrated fixture with a ledger row, waiver, closed lease, run event and an ownerless worktree row.
function richProject(name) {
  const dir = writeFixture(makeRepo(name))
  assert.equal(migrate(dir).status, 0)
  const db = store.openStore(dir)
  store.tx(db, () => {
    db.prepare("INSERT INTO kv (key, value) VALUES ('waivers:07', '[]')").run()
    db.prepare("INSERT INTO local_kv (key, value) VALUES ('leases', ?)").run(JSON.stringify([{ id: 'c1', role: 'research', phase: '07', begin: '2026-12-01T00:00:00.000Z', end: '2026-12-01T01:00:00.000Z', closed: 'end' }]))
    db.prepare("INSERT INTO run_events (event_type, data) VALUES ('probe', '{}')").run()
    db.prepare("INSERT INTO worktrees (path, branch, base, phase_id) VALUES ('/x/wt', 'wt/7', 'main', '07')").run()
  })
  db.close()
  return dir
}

test('delete the store: the next open imports every table from the dump, byte for byte, and a second open changes nothing', () => {
  const dir = richProject('restore')
  const before = dumpFiles(dir)
  assert.ok(before['run_events.jsonl'].includes('probe'))
  assert.equal(before['worktrees.jsonl'], undefined)
  assert.equal(before['local_kv.jsonl'], undefined)
  assert.ok(!before['kv.jsonl'].includes('leases'))
  deleteStore(dir)
  store.openStore(dir).close()
  assert.deepEqual(dumpFiles(dir), before)
  const db = store.openStore(dir)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM local_kv WHERE key = ?').get('leases').n, 0)
  db.close()
  assert.deepEqual(dumpFiles(dir), before)
})

test('a corrupt or foreign-key-torn dump refuses on open, names the file and line, and writes nothing', () => {
  const dir = richProject('torn')
  const clean = dumpFiles(dir)
  const attempt = (file, text, code) => {
    deleteStore(dir)
    fs.writeFileSync(path.join(stateDir(dir), file), text)
    const r = migrate(dir)
    assert.equal(r.status, 1)
    assert.match(r.json.error, code)
    assert.equal(fs.readFileSync(path.join(stateDir(dir), file), 'utf-8'), text)
    fs.writeFileSync(path.join(stateDir(dir), file), clean[file])
  }
  attempt('kv.jsonl', `${clean['kv.jsonl']}{not json\n`, /DUMP_CORRUPT: kv\.jsonl:\d+/)
  const tornRow = { ...JSON.parse(clean['plans.jsonl'].split('\n')[0]), phase_id: '99' }
  attempt('plans.jsonl', `${JSON.stringify(tornRow)}\n`, /DUMP_TORN: plans\.jsonl:1/)
  deleteStore(dir)
  assert.equal(migrate(dir).status, 0)
})

test('a legacy DECISIONS.jsonl is imported once when no dump exists, then deleted; a later one is ignored', () => {
  const dir = writeFixture(makeRepo('legacy'))
  const first = migrate(dir)
  assert.equal(first.json.counts.decisions, 2)
  assert.equal(fs.existsSync(path.join(dir, '.planning', 'DECISIONS.jsonl')), false)
  assert.equal(dumpFiles(dir)['decisions.jsonl'].trimEnd().split('\n').length, 2)
  const third = { ...DECISION_LINES[0], id: 'D-3' }
  fs.writeFileSync(path.join(dir, '.planning', 'DECISIONS.jsonl'), `${JSON.stringify(third)}\n`)
  assert.equal(migrate(dir).json.counts.decisions, 2)
})

test('a store with rows and a project dump merge by union on open: neither side loses a row', () => {
  const dir = writeFixture(makeRepo('rows-and-dump'))
  assert.equal(migrate(dir).status, 0)
  const saved = dumpFiles(dir)
  deleteStore(dir)
  const db = store.openStore(dir)
  db.prepare("INSERT INTO run_events (event_type, data) VALUES ('probe', '{}')").run()
  db.close()
  Object.entries(saved).forEach(([f, text]) => fs.writeFileSync(path.join(stateDir(dir), f), text))
  const merged = store.openStore(dir)
  assert.equal(merged.prepare('SELECT COUNT(*) AS n FROM phases').get().n, 3)
  assert.equal(merged.prepare("SELECT COUNT(*) AS n FROM run_events WHERE event_type = 'probe'").get().n, 1)
  merged.close()
})

test('a dispatch-only dump (no STATE view) restores, then the markdown import still runs; the nested .gitignore ignores state tmp files', () => {
  const dir = writeFixture(makeRepo('dispatch-only'))
  assert.equal(gsd(dir, 'dispatch', 'begin', '--phase', '7', '--role', 'executor', '--id', 'e1').status, 0)
  assert.match(fs.readFileSync(path.join(dir, '.planning', '.gitignore'), 'utf-8'), /^state\/\*\.tmp$/m)
  deleteStore(dir)
  const m = migrate(dir)
  assert.equal(m.status, 0, m.stderr)
  assert.equal(m.json.counts.phases, 3)
  const db = store.openStore(dir)
  assert.ok(db.prepare("SELECT 1 FROM kv WHERE key = 'view:STATE.md'").get())
  db.close()
})

test('gsd-tools commit reports backup_untracked with the fix when .planning is ignored, and when commit_docs is false', () => {
  const dir = writeFixture(makeRepo('ignored'))
  fs.writeFileSync(path.join(dir, '.gitignore'), '.planning/\n')
  assert.equal(migrate(dir).status, 0)
  const ignored = JSON.parse(spawnSync(process.execPath, [TOOLS, 'commit', 'x', '--files', '.planning/STATE.md'], { cwd: dir, encoding: 'utf-8' }).stdout)
  assert.equal(ignored.reason, 'skipped_gitignored')
  assert.ok(!ignored.backup_untracked.some((f) => f.endsWith('.db')))
  assert.match(ignored.fix, /!\.planning\/state\//)
  const free = writeFixture(makeRepo('docsoff'))
  fs.writeFileSync(path.join(free, '.planning', 'config.json'), JSON.stringify({ commit_docs: false }))
  const off = JSON.parse(spawnSync(process.execPath, [TOOLS, 'commit', 'x', '--files', '.planning/STATE.md'], { cwd: free, encoding: 'utf-8' }).stdout)
  assert.equal(off.reason, 'skipped_commit_docs_false')
  assert.deepEqual(off.backup_untracked, ['.planning/state', '.planning/.gitattributes', '.planning/.gitignore'])
})

test('a plain file in .planning/phases does not stop the migrate (ENOTDIR)', () => {
  const dir = writeFixture(makeRepo('plain-file'))
  fs.writeFileSync(path.join(dir, '.planning', 'phases', 'integ-57-FINAL-REVIEW.md'), '# review\n')
  const r = migrate(dir)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.migrated, true)
})

test('a write on a deleted store imports the committed dump first, so no dump row is lost', () => {
  const dir = richProject('empty-write')
  const before = dumpFiles(dir)
  deleteStore(dir)
  const write = gsd(dir, 'dispatch', 'begin', '--phase', '7', '--role', 'executor', '--id', 'e9')
  assert.equal(write.status, 0, write.stdout)
  const after = dumpFiles(dir)
  assert.deepEqual({ ...after, 'run_events.jsonl': '' }, { ...before, 'run_events.jsonl': '' })
  assert.ok(after['run_events.jsonl'].startsWith(before['run_events.jsonl']))
  assert.match(after['run_events.jsonl'], /dispatch_begin/)
})

test('re-importing a ROADMAP whose milestone heading changed updates the milestone in place', () => {
  const dir = writeFixture(makeRepo('rename'))
  assert.equal(migrate(dir).status, 0)
  const rows = () => {
    const db = store.openStore(dir)
    try {
      return {
        milestones: db.prepare('SELECT id, name, version, status FROM milestones ORDER BY id').all(),
        phases: db.prepare('SELECT id, milestone_id FROM phases ORDER BY id').all(),
      }
    } finally { db.close() }
  }
  const before = rows()
  const roadmap = path.join(dir, '.planning', 'ROADMAP.md')
  fs.writeFileSync(roadmap, ROADMAP_MD.replace('## v1.0 Fixture', '## ✅ v1.0 Fixture renamed (SHIPPED)').replace('## v1.1 Second', '## 🚧 v1.1 Second (In Progress)'))
  assert.equal(migrate(dir).status, 0)
  const after = rows()
  assert.equal(after.milestones.length, before.milestones.length)
  assert.deepEqual(after.milestones.map((m) => m.id), before.milestones.map((m) => m.id))
  const byVersion = (v) => after.milestones.find((m) => m.version === v)
  assert.match(byVersion('v1.0').name, /renamed \(SHIPPED\)/)
  assert.match(byVersion('v1.1').name, /In Progress/)
  assert.deepEqual(after.phases, before.phases)
})

test('the milestone-version migration merges existing duplicate-version rows into the lowest id', () => {
  const dir = makeRepo('dupes')
  const db = new Database(store.resolveStorePath(dir))
  store.MIGRATIONS.slice(0, 3).forEach((m) => db.exec(m))
  db.pragma('user_version = 3')
  db.prepare("INSERT INTO milestones (id, name, version, status) VALUES (1, 'old', 'v1', 'draft'), (2, 'new', 'v1', 'completed')").run()
  db.prepare("INSERT INTO phases (id, milestone_id, name, goal, status) VALUES ('01', 2, 'p', 'g', 'pending')").run()
  db.close()
  const again = store.openStore(dir)
  assert.deepEqual(again.prepare('SELECT id, name, status FROM milestones').all(), [{ id: 1, name: 'new', status: 'completed' }])
  assert.equal(again.prepare("SELECT milestone_id FROM phases WHERE id = '01'").get().milestone_id, 1)
  again.close()
})

test('the v6 upgrade strips the machine-local path from worktree events and leaves other events alone', () => {
  const dir = makeRepo('wt-path')
  const db = new Database(store.resolveStorePath(dir))
  store.MIGRATIONS.slice(0, 4).forEach((m) => db.exec(m))
  db.pragma('user_version = 4')
  db.prepare(`INSERT INTO run_events (id, event_type, data) VALUES (1, 'worktree_add', '{"path":"/home/u/x","branch":"b"}'), (2, 'probe', '{"path":"/keep"}')`).run()
  db.close()
  const again = store.openStore(dir)
  assert.deepEqual(again.prepare('SELECT event_type, data FROM run_events ORDER BY event_type').all(),
    [{ event_type: 'probe', data: '{"path":"/keep"}' }, { event_type: 'worktree_add', data: '{"branch":"b"}' }])
  again.close()
})

test('a re-import with identical inputs leaves every updated_at untouched; a changed phase name moves only that row', () => {
  const dir = writeFixture(makeRepo('untouched'))
  assert.equal(migrate(dir).status, 0)
  const withDb = (fn) => {
    const db = store.openStore(dir)
    try { return fn(db) } finally { db.close() }
  }
  const OLD = '2000-01-01 00:00:00'
  withDb((db) => ['milestones', 'phases', 'plans'].forEach((t) => db.prepare(`UPDATE ${t} SET updated_at = ?`).run(OLD)))
  const stamps = () => withDb((db) => Object.fromEntries(
    [['phases', 'id'], ['plans', 'id'], ['milestones', 'version']]
      .flatMap(([t, k]) => db.prepare(`SELECT ${k} AS k, updated_at FROM ${t}`).all().map((r) => [`${t}:${r.k}`, r.updated_at]))))
  assert.equal(migrate(dir).status, 0)
  const same = stamps()
  assert.equal(Object.keys(same).length, 7)
  assert.ok(Object.values(same).every((v) => v === OLD), 'identical re-import rewrote a row')

  const roadmap = path.join(dir, '.planning', 'ROADMAP.md')
  fs.writeFileSync(roadmap, ROADMAP_MD.replaceAll('Beta', 'Betta'))
  assert.equal(migrate(dir).status, 0)
  const changed = Object.entries(stamps()).filter(([, v]) => v !== OLD).map(([k]) => k)
  assert.deepEqual(changed, ['phases:08'])
})

const itemsAndRevs = (dir) => {
  const db = store.openStore(dir)
  try {
    return { items: db.prepare('SELECT id, list, text, status, rev FROM state_items ORDER BY id').all(), kv: db.prepare('SELECT key, rev FROM kv ORDER BY key').all() }
  } finally { db.close() }
}

test('an identical re-import writes no version; a changed decision list removes the dropped item and adds the new one', () => {
  const dir = writeFixture(makeRepo('reimport-items'))
  assert.equal(migrate(dir).status, 0)
  const first = itemsAndRevs(dir)
  assert.equal(migrate(dir).status, 0)
  assert.deepEqual(itemsAndRevs(dir), first)
  fs.writeFileSync(path.join(dir, '.planning', 'STATE.md'), STATE_MD.replace('- Keep markdown views', '- Keep views'))
  assert.equal(migrate(dir).status, 0)
  const after = itemsAndRevs(dir).items
  assert.deepEqual(after.filter((r) => r.status === 'open').map((r) => r.text), ['Use SQLite for state', 'Keep views', '| 07-01 | 3 min | 2 tasks | 4 files |'])
  assert.equal(after.filter((r) => r.status === 'removed').length, first.items.length)
})

test('a milestone id derives from its version: equal across clones, not 1', () => {
  const ids = ['mid-a', 'mid-b'].map((n) => {
    const dir = writeFixture(makeRepo(n))
    assert.equal(migrate(dir).status, 0)
    const db = store.openStore(dir)
    try { return db.prepare('SELECT id, version FROM milestones ORDER BY id').all() } finally { db.close() }
  })
  assert.deepEqual(ids[0], ids[1])
  ids[0].forEach((m) => {
    assert.equal(m.id, parseInt(require('crypto').createHash('sha1').update(m.version).digest('hex').slice(0, 12), 16))
    assert.notEqual(m.id, 1)
  })
})
