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

const runAsync = (dir, ...args) => new Promise((resolve) => {
  const child = require('child_process').spawn(process.execPath, [TOOLS, ...args], { cwd: dir })
  let stdout = ''
  child.stdout.on('data', (d) => { stdout += d })
  child.on('close', (status) => resolve({ status, json: JSON.parse(stdout || 'null') }))
})

test('plan checkpoint: two concurrent plans keep their own next_task_index; a read-back returns the row, an unknown plan exists:false', async () => {
  const dir = makeProject('plan-checkpoint')
  const results = await Promise.all([
    runAsync(dir, 'plan', 'checkpoint', '07-01', '--task', '2', '--commit', SHA, '--next', '3'),
    runAsync(dir, 'plan', 'checkpoint', '07-02', '--task', '5', '--commit', SHA, '--next', '6'),
  ])
  assert.deepEqual(results.map((r) => r.status), [0, 0])
  const first = run(dir, 'plan', 'checkpoint', '07-01').json
  const second = run(dir, 'plan', 'checkpoint', '07-02').json
  assert.deepEqual([first.next_task_index, first.last_completed_task, first.task_commit_hash], [3, 2, SHA])
  assert.deepEqual([second.next_task_index, second.last_completed_task], [6, 5])
  assert.deepEqual(run(dir, 'plan', 'checkpoint', '07-03').json, { plan: '07-03', exists: false })
  assert.equal(getHistory(dir).filter((e) => e.type === 'task_checkpoint').length, 2)
})

test('phase checkpoint writes the row and one event; an invalid --step writes neither; resume brief and roadmap next read the row', () => {
  const dir = makeProject('phase-checkpoint')
  const events = () => getHistory(dir).filter((e) => e.type === 'checkpoint').length
  assert.equal(run(dir, 'phase', 'checkpoint', '7', '--step', 'bogus', '--status', 'complete').status, 1)
  assert.equal(events(), 0)
  const written = run(dir, 'phase', 'checkpoint', '7', '--step', 'execute', '--status', 'complete')
  assert.equal(written.status, 0)
  assert.equal(written.json.written, true)
  assert.equal(written.json.path, undefined)
  assert.equal(events(), 1)
  assert.equal(fs.existsSync(path.join(dir, '.planning', 'phases', '07-alpha', 'CHECKPOINT.json')), false)
  const brief = run(dir, 'resilience', 'resume-brief', '7').json
  assert.deepEqual([brief.checkpoint.found, brief.checkpoint.last_step, brief.resume_from], [true, 'execute', 'verify'])
})

test('check-staleness answers from the checkpoint row when no file exists; no row is file_exists false', () => {
  const dir = makeProject('staleness')
  const file = '.planning/phases/07-alpha/TASK-CHECKPOINT-07-01.json'
  assert.deepEqual([run(dir, 'resilience', 'check-staleness', file).json.file_exists, run(dir, 'resilience', 'check-staleness', file).json.stale], [false, null])
  run(dir, 'plan', 'checkpoint', '07-01', '--task', '1', '--commit', SHA, '--next', '2')
  const row = run(dir, 'resilience', 'check-staleness', file).json
  assert.deepEqual([row.file_exists, row.stale, row.age_minutes < 1], [true, false, true])
  assert.equal(fs.existsSync(path.join(dir, file)), false)
})

test('phase complete refuses while the checkpoint row is at execute and with no row, and passes at verify', () => {
  const dir = makeProject('lifecycle')
  run(dir, 'plan', 'complete', '07-01', '--self-check', 'passed', '--commit', SHA)
  run(dir, 'plan', 'complete', '07-02', '--self-check', 'passed', '--commit', SHA)
  run(dir, 'phase', 'verdict', '7', '--status', 'passed', '--commit', SHA)
  const refused = (r) => (r.json?.validation_errors ?? []).filter((e) => /checkpoint/.test(e))
  assert.match(refused(run(dir, 'phase', 'complete', '7'))[0], /checkpoint not recorded/)
  run(dir, 'phase', 'checkpoint', '7', '--step', 'execute', '--status', 'complete')
  assert.match(refused(run(dir, 'phase', 'complete', '7'))[0], /last_step is execute/)
  run(dir, 'phase', 'checkpoint', '7', '--step', 'verify', '--status', 'passed')
  assert.deepEqual(refused(run(dir, 'phase', 'complete', '7')), [])
})

test('state migrate imports CHECKPOINT.json and TASK-CHECKPOINT files once; a later checkpoint survives a second migrate', () => {
  const dir = makeProject('legacy-checkpoint')
  const pd = path.join(dir, '.planning', 'phases', '07-alpha')
  fs.writeFileSync(path.join(pd, 'CHECKPOINT.json'), JSON.stringify({ last_step: 'execute', step_status: 'complete', resume_from: 'verify' }))
  fs.writeFileSync(path.join(pd, 'TASK-CHECKPOINT-07-01.json'), JSON.stringify({ plan: '07-01', next_task_index: 4 }))
  fs.writeFileSync(path.join(pd, 'TASK-CHECKPOINT.json'), JSON.stringify({ plan: '02', next_task_index: 7 }))
  migrateFixture(dir)
  assert.equal(run(dir, 'plan', 'checkpoint', '07-01').json.next_task_index, 4)
  assert.equal(run(dir, 'plan', 'checkpoint', '07-02').json.next_task_index, 7)
  assert.equal(run(dir, 'resilience', 'resume-brief', '7').json.resume_from, 'verify')
  run(dir, 'phase', 'checkpoint', '7', '--step', 'verify', '--status', 'passed')
  migrateFixture(dir)
  assert.equal(run(dir, 'resilience', 'resume-brief', '7').json.resume_from, 'done')
})

test('finding next: one call is 7-R01; two concurrent calls are 7-R01 and 7-R02; a REVIEW.md holding 7-R05 continues at 7-R06', async () => {
  const dir = makeProject('findings')
  assert.equal(run(dir, 'finding', 'next', '7').json.id, '7-R01')
  const two = await Promise.all([runAsync(dir, 'finding', 'next', '7'), runAsync(dir, 'finding', 'next', '7')])
  assert.deepEqual(two.map((r) => r.json.id).sort(), ['7-R02', '7-R03'])
  const seeded = makeProject('findings-seeded')
  fs.writeFileSync(path.join(seeded, '.planning', 'phases', '07-alpha', '07-REVIEW.md'), '| 7-R05 | HIGH | open |\n| 7-R02 | LOW | fixed |\n')
  assert.equal(run(seeded, 'finding', 'next', '7').json.id, '7-R06')
  assert.equal(run(seeded, 'finding', 'next', 'x').status, 1)
  assert.equal(getHistory(seeded).filter((e) => e.type === 'finding_id').length, 1)
})

test('blocked-owner: needs a ledger decision, sets the plan blocked, and the gate accepts it', () => {
  const dir = makeProject('blocked')
  const DECISIONS = path.resolve(__dirname, '../../get-shit-done/bin/decisions.js')
  const added = spawnSync(process.execPath, [DECISIONS, 'add', '--kind', 'decision', '--source', 's', '--question', 'owner only', '--answer', 'block', '--phases', '7', '--cwd', dir], { encoding: 'utf-8' })
  const id = (added.stdout.match(/\b[DA]-[0-9a-z]+\b/) ?? [])[0]
  assert.ok(id, added.stdout + added.stderr)
  assert.equal(run(dir, 'plan', 'complete', '07-02', '--self-check', 'blocked-owner', '--commit', SHA).status, 1)
  assert.equal(run(dir, 'plan', 'complete', '07-02', '--self-check', 'passed', '--decision', id, '--commit', SHA).status, 1)
  assert.equal(run(dir, 'plan', 'complete', '07-02', '--self-check', 'blocked-owner', '--decision', 'D-nope00', '--commit', SHA).status, 1)
  assert.match(gateErrors(dir).join('\n'), /07-02-SUMMARY\.md plan outcome not recorded/)
  run(dir, 'plan', 'complete', '07-01', '--self-check', 'passed', '--commit', SHA)
  const blocked = run(dir, 'plan', 'complete', '07-02', '--self-check', 'blocked-owner', '--decision', id, '--commit', SHA)
  assert.equal(blocked.status, 0, blocked.stderr)
  assert.equal(blocked.json.decision, id)
  run(dir, 'phase', 'verdict', '7', '--status', 'passed', '--commit', SHA)
  assert.doesNotMatch(gateErrors(dir).join('\n'), /07-02-SUMMARY|plan outcome not recorded/)
})
