const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawnSync } = require('child_process')
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { getHistory } = require('../../get-shit-done/bin/execution-log.js')
const { migrateFixture } = require('../helpers/store-fixture.js')

const TOOLS = path.resolve(__dirname, '../../get-shit-done/bin/gsd-tools.js')
const SHA = 'abc1234'
let root

before(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-outcome-'))) })
after(() => fs.rmSync(root, { recursive: true, force: true }))

const run = (dir, ...args) => {
  const r = spawnSync(process.execPath, [TOOLS, ...args], { cwd: dir, encoding: 'utf-8' })
  let json = null
  try { json = JSON.parse(r.stdout) } catch { /* not JSON */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json }
}

// A migrated repo with phase 07 holding plans 07-01 and 07-02 (PLAN and SUMMARY files). `legacy` writes the old status
// text (Self-Check headings, a frontmatter status) before the import; otherwise no outcome is recorded.
function makeProject(name, legacy = false) {
  const dir = path.join(root, name)
  const phaseDir = path.join(dir, '.planning', 'phases', '07-alpha')
  fs.mkdirSync(phaseDir, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: dir })
  const planning = (rel, text) => fs.writeFileSync(path.join(dir, '.planning', rel), text)
  planning('STATE.md', '# Project State\n\n## Current Position\n\nPhase: 07 of 07 (Alpha)\nStatus: executing\n\n## Notes\n\nnone\n')
  planning('ROADMAP.md', '# Roadmap\n\n## v1.0 Fixture\n\n- [ ] Phase 07: Alpha\n\n### Phase 07: Alpha\n\n**Goal:** first\n**Depends on:** None\n')
  ;['01', '02'].forEach((n) => {
    fs.writeFileSync(path.join(phaseDir, `07-${n}-PLAN.md`), `---\nphase: 07\nplan: ${n}\n---\n`)
    fs.writeFileSync(path.join(phaseDir, `07-${n}-SUMMARY.md`), `# ${n}\n${legacy ? '\n## Self-Check: PASSED\n' : ''}`)
  })
  fs.writeFileSync(path.join(phaseDir, '07-VERIFICATION.md'), `---\n${legacy ? 'status: passed\n' : ''}open_critical_high: 0\n---\n# Verification\n`)
  migrateFixture(dir)
  return dir
}

const gateErrors = (dir) => {
  const r = run(dir, 'verify', 'phase-gate', '7')
  return [...(r.json?.errors ?? []), ...(r.json?.work_errors ?? []), ...(r.json?.form_errors ?? [])].map((e) => e.message ?? String(e))
}

test('verdict and plan outcome gate the evidence: recorded passed clears it, gaps_found reports it', () => {
  const dir = makeProject('gate')
  const before = gateErrors(dir).join('\n')
  assert.match(before, /verdict not recorded/)
  assert.match(before, /07-01-SUMMARY\.md plan outcome not recorded/)
  assert.equal(run(dir, 'plan', 'complete', '07-01', '--self-check', 'passed', '--commit', SHA).status, 0)
  assert.equal(run(dir, 'plan', 'complete', '07-02', '--self-check', 'passed', '--commit', SHA).status, 0)
  run(dir, 'phase', 'verdict', '7', '--status', 'passed', '--commit', SHA)
  const passed = gateErrors(dir).join('\n')
  assert.doesNotMatch(passed, /verdict not recorded|plan outcome not recorded|Self-Check is/)
  run(dir, 'phase', 'verdict', '7', '--status', 'gaps_found', '--commit', SHA)
  assert.match(gateErrors(dir).join('\n'), /VERIFICATION\.md status is gaps_found/)
})

test('a failed plan outcome is a work error naming the plan; frontmatter status and SUMMARY text record nothing', () => {
  const dir = makeProject('failed')
  fs.writeFileSync(path.join(dir, '.planning', 'phases', '07-alpha', '07-VERIFICATION.md'), '---\nstatus: passed\nopen_critical_high: 0\n---\n')
  run(dir, 'plan', 'complete', '07-01', '--self-check', 'passed', '--commit', SHA)
  run(dir, 'plan', 'complete', '07-02', '--self-check', 'failed', '--commit', SHA)
  const errors = gateErrors(dir).join('\n')
  assert.match(errors, /07-02-SUMMARY\.md Self-Check is failed/)
  assert.doesNotMatch(errors, /07-01-SUMMARY/)
  assert.match(errors, /verdict not recorded/)
})

test('allow-lists: a bad status, self-check or sha exits 1 and records no row and no event', () => {
  const dir = makeProject('allow')
  const events = () => getHistory(dir).filter((e) => e.type === 'phase_verdict' || e.type === 'plan_complete').length
  assert.equal(run(dir, 'phase', 'verdict', '7', '--status', 'done', '--commit', SHA).status, 1)
  assert.equal(run(dir, 'phase', 'verdict', '7', '--status', 'passed', '--commit', 'zz').status, 1)
  assert.equal(run(dir, 'plan', 'complete', '07-01', '--self-check', 'ok', '--commit', SHA).status, 1)
  assert.equal(events(), 0)
  const ok = run(dir, 'phase', 'verdict', '7', '--status', 'passed', '--commit', SHA)
  assert.deepEqual(ok.json, { phase: '7', status: 'passed', commit: SHA, recorded: true })
  assert.equal(events(), 1)
})

test('an unknown phase or plan exits 1 with no event; a recorded verdict moves the phase row', () => {
  const dir = makeProject('unknown')
  assert.equal(run(dir, 'phase', 'verdict', '99', '--status', 'passed', '--commit', SHA).status, 1)
  assert.equal(run(dir, 'plan', 'complete', '07-09', '--self-check', 'passed', '--commit', SHA).status, 1)
  assert.equal(getHistory(dir).filter((e) => e.type === 'phase_verdict' || e.type === 'plan_complete').length, 0)
  run(dir, 'phase', 'verdict', '7', '--status', 'human_needed', '--commit', SHA)
  const { openStore } = require('../../get-shit-done/bin/state-store.js')
  const db = openStore(dir)
  assert.equal(db.prepare(`SELECT status FROM phases WHERE id = '07'`).get().status, 'human_needed')
  db.close()
})

test('state migrate imports a legacy VERIFICATION status and Self-Check once; a later verdict survives a second migrate', () => {
  const dir = makeProject('legacy', true)
  assert.equal(JSON.parse(execFileSync(process.execPath, [TOOLS, 'state', 'migrate'], { cwd: dir, encoding: 'utf-8' })).counts.outcomes, 3)
  assert.equal(run(dir, 'phase', 'verdict', '7', '--status', 'gaps_found', '--commit', SHA).status, 0)
  assert.equal(migrateFixture(dir).counts.outcomes, 3)
  const errors = gateErrors(dir).join('\n')
  assert.match(errors, /VERIFICATION\.md status is gaps_found/)
  assert.doesNotMatch(errors, /plan outcome not recorded/)
})
