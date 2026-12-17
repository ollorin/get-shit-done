const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawnSync } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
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

// Re-migrating stamps updated_at with the clock, so the comparison leaves the *_at columns out.
const withoutClock = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !/_at$/.test(k)))

function dump(dir) {
  const db = store.openStore(dir)
  try {
    return ['phases', 'plans', 'decisions', 'kv', 'state_items']
      .map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all().map(withoutClock)))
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
  assert.equal(db.pragma('user_version', { simple: true }), 3)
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
