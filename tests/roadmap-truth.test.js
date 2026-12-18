'use strict';
const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeProject, gsd, writeEvidence, completePhaseLikeWorkflow, events, append, git } = require('./helpers/roadmap-fixture.js');

const dirs = [];
const project = (phases, cfg) => { const d = makeProject(phases, cfg); dirs.push(d); return d; };
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });
const ROAD = [{ n: '1', name: 'one' }, { n: '2', name: 'two', deps: 'Phase 1' }, { n: '3', name: 'three' }];

describe('U2 init execute-roadmap fields', () => {
  test('no-config project gets the defaults', () => {
    const dir = project(ROAD, {});
    const r = gsd(dir, ['init', 'execute-roadmap']).json;
    assert.strictEqual(r.coordinator_model, 'sonnet');
    assert.strictEqual(r.ruling_model, 'opus');
    assert.strictEqual(r.ruling_model_fallback, 'opus');
    assert.strictEqual(r.utility_model, 'haiku');
    assert.strictEqual(r.reviewer_model, 'sonnet');
    assert.strictEqual(r.legacy, true);
    assert.strictEqual(r.milestone_version, 'v1.0');
    assert.strictEqual(r.milestone_slug, 'test-milestone');
    assert.strictEqual(r.base_branch, null);
    assert.strictEqual(r.auto_mode, false);
  });
  test('config overrides flow through', () => {
    const dir = project(ROAD, { ruling_model: 'fable', ruling_model_fallback: 'opus2', utility_model: 'u', reviewer_model: 'r', coordinator_model: 'c', git: { base_branch: 'trunk' } });
    const r = gsd(dir, ['init', 'execute-roadmap']).json;
    assert.deepStrictEqual([r.ruling_model, r.ruling_model_fallback, r.utility_model, r.reviewer_model, r.coordinator_model, r.base_branch], ['fable', 'opus2', 'u', 'r', 'c', 'trunk']);
  });
});

describe('U3 phaseTruth drives next_executable', () => {
  test('summaries = plans but no VERIFICATION is not complete; its dependent is blocked (B3 pin)', () => {
    const dir = project(ROAD);
    writeEvidence(dir, 1, { verification: null });
    const r = gsd(dir, ['init', 'execute-roadmap']).json;
    assert.ok(r.next_executable.includes('1'));
    assert.deepStrictEqual(r.blocked_phases.find(b => b.phase === '2').missing_deps, ['1']);
  });
  test('gaps_found is not complete', () => {
    const dir = project(ROAD);
    writeEvidence(dir, 1, { verification: 'gaps_found' });
    const r = gsd(dir, ['init', 'execute-roadmap']).json;
    assert.ok(r.next_executable.includes('1'));
    assert.ok(r.blocked_phases.some(b => b.phase === '2'));
  });
  test('passed + Self-Check + commits + checkbox is complete and unblocks the dependent', () => {
    const dir = project(ROAD);
    writeEvidence(dir, 1);
    assert.strictEqual(completePhaseLikeWorkflow(dir, 1).rc, 0);
    const r = gsd(dir, ['init', 'execute-roadmap']).json;
    assert.ok(!r.next_executable.includes('1'));
    assert.ok(r.next_executable.includes('2'));
  });
  test('an E2E-TEST-PLAN.md artifact is not counted as a plan', () => {
    const dir = project(ROAD);
    writeEvidence(dir, 1);
    assert.strictEqual(completePhaseLikeWorkflow(dir, 1).rc, 0);
    const phases = path.join(dir, '.planning', 'phases');
    const d = fs.readdirSync(phases).find(n => /^0*1-/.test(n));
    fs.writeFileSync(path.join(phases, d, 'E2E-TEST-PLAN.md'), '# e2e\n');
    const r = gsd(dir, ['init', 'execute-roadmap']).json;
    assert.ok(!r.next_executable.includes('1'));
    assert.ok(r.next_executable.includes('2'));
  });
  test('passed evidence without the ROADMAP checkbox is not complete', () => {
    const dir = project(ROAD);
    writeEvidence(dir, 1);
    const r = gsd(dir, ['init', 'execute-roadmap']).json;
    assert.ok(r.next_executable.includes('1'));
  });
});

describe('U4 phase checkpoint', () => {
  test('writes the coordinator checkpoint shape', () => {
    const dir = project(ROAD);
    writeEvidence(dir, 1);
    const r = gsd(dir, ['phase', 'checkpoint', '1', '--step', 'verify', '--status', 'passed', '--files', 'a.js,b.js']);
    assert.strictEqual(r.rc, 0);
    const cp = JSON.parse(r.out);
    assert.strictEqual(cp.written, true);
    delete cp.written;
    assert.deepStrictEqual(Object.keys(cp), ['phase', 'phase_name', 'last_step', 'step_status', 'timestamp', 'files_touched', 'key_context', 'resume_from']);
    assert.strictEqual(cp.phase, 1);
    assert.strictEqual(cp.last_step, 'verify');
    assert.strictEqual(cp.resume_from, 'done');
    assert.deepStrictEqual(cp.files_touched, ['a.js', 'b.js']);
  });
  test('rejects an unknown step and a missing phase', () => {
    const dir = project(ROAD);
    writeEvidence(dir, 1);
    assert.notStrictEqual(gsd(dir, ['phase', 'checkpoint', '1', '--step', 'nope', '--status', 'passed']).rc, 0);
    assert.notStrictEqual(gsd(dir, ['phase', 'checkpoint', '9', '--step', 'verify', '--status', 'passed']).rc, 0);
  });
  test('N1: phase complete succeeds after an execute-phase-only run, and still refuses without passed', () => {
    const dir = project(ROAD);
    writeEvidence(dir, 1);
    assert.notStrictEqual(gsd(dir, ['phase', 'complete', '1']).rc, 0, 'no checkpoint row yet');
    gsd(dir, ['phase', 'checkpoint', '1', '--step', 'verify', '--status', 'passed']);
    assert.strictEqual(gsd(dir, ['phase', 'complete', '1']).rc, 0);
    writeEvidence(dir, 3, { verification: 'gaps_found' });
    gsd(dir, ['phase', 'checkpoint', '3', '--step', 'verify', '--status', 'gaps_found']);
    assert.notStrictEqual(gsd(dir, ['phase', 'complete', '3']).rc, 0);
  });
});

describe('U5 gate pre-pr set logic', () => {
  test('a phase started twice with one complete passes the count check', () => {
    const dir = project(ROAD);
    writeEvidence(dir, 1);
    completePhaseLikeWorkflow(dir, 1);
    append(dir, { type: 'phase_start', phase: '1' });
    append(dir, { type: 'phase_start', phase: '1' });
    append(dir, { type: 'phase_complete', phase: '1' });
    const r = gsd(dir, ['gate', 'pre-pr']);
    assert.strictEqual(r.json.error, undefined);
    assert.strictEqual(r.json.action_required, true);
  });
  test('started with no complete fails naming it', () => {
    const dir = project(ROAD);
    append(dir, { type: 'phase_start', phase: '3' });
    const r = gsd(dir, ['gate', 'pre-pr']);
    assert.deepStrictEqual(r.json.incomplete_phases, ['3']);
  });
  test('a phase_complete event without disk truth fails', () => {
    const dir = project(ROAD);
    append(dir, { type: 'phase_start', phase: '1' });
    append(dir, { type: 'phase_complete', phase: '1' });
    const r = gsd(dir, ['gate', 'pre-pr']);
    assert.deepStrictEqual(r.json.incomplete_phases, ['1']);
  });
  test('a parked phase blocks the gate', () => {
    const dir = project(ROAD);
    append(dir, { type: 'phase_parked', phase: '3' });
    assert.deepStrictEqual(gsd(dir, ['gate', 'pre-pr']).json.incomplete_phases, ['3']);
  });
});

describe('record and gate pre-pr with form debt (N9: one mechanism, the verdict row)', () => {
  const tick = (dir) => { const rm = path.join(dir, '.planning', 'ROADMAP.md'); fs.writeFileSync(rm, fs.readFileSync(rm, 'utf8').replace('- [ ] **Phase 1', '- [x] **Phase 1')); };
  const formOnly = (dir) => {
    const pd = writeEvidence(dir, 1, { outcome: false });
    fs.writeFileSync(path.join(pd, '01-01-SUMMARY.md'), '# no self-check\n');
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'feat(01-01): x');
    gsd(dir, ['phase', 'checkpoint', '1', '--step', 'verify', '--status', 'passed']);
  };
  test('form-only gaps neither consume a gap cycle nor park; phase complete --form-debt then record completed; pre-pr prints the debt from the store', () => {
    const dir = project(ROAD, {});
    append(dir, { type: 'phase_start', phase: '1' });
    formOnly(dir);
    const rec = gsd(dir, ['roadmap', 'record', '--phase', '1', '--result', JSON.stringify({ status: 'gaps_found' })]).json;
    assert.strictEqual(rec.action, 'complete_form_debt');
    assert.ok(!events(dir).some((e) => ['phase_incomplete', 'phase_parked', 'gap_cycle'].includes(e.type)));
    assert.strictEqual(gsd(dir, ['phase', 'complete', '1', '--form-debt']).rc, 0);
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'docs(01): complete');
    const done = gsd(dir, ['roadmap', 'record', '--phase', '1', '--result', JSON.stringify({ status: 'completed' })]).json;
    assert.deepStrictEqual([done.action, done.form_debt.length > 0], ['complete', true]);
    assert.strictEqual(gsd(dir, ['roadmap', 'next']).json.phase, '2');
    for (const n of ['2', '3']) { writeEvidence(dir, n); completePhaseLikeWorkflow(dir, n); append(dir, { type: 'phase_start', phase: n }); append(dir, { type: 'phase_complete', phase: n }); }
    const gate = gsd(dir, ['gate', 'pre-pr']);
    assert.strictEqual(gate.rc, 0);
    assert.strictEqual(gate.json.form_debt[0].phase, '1');
    assert.ok(gate.json.form_debt[0].items.length > 0);
    assert.ok(!events(dir).some((e) => e.type === 'phase_form_debt'));
  });
  test('pre-pr reads debt recorded in the verdict row even when the log holds only phase_complete', () => {
    const dir = project(ROAD, {});
    formOnly(dir);
    gsd(dir, ['phase', 'complete', '1', '--form-debt']);
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'docs(01): complete');
    append(dir, { type: 'phase_start', phase: '1' }); append(dir, { type: 'phase_complete', phase: '1' });
    for (const n of ['2', '3']) { writeEvidence(dir, n); completePhaseLikeWorkflow(dir, n); append(dir, { type: 'phase_start', phase: n }); append(dir, { type: 'phase_complete', phase: n }); }
    assert.strictEqual(gsd(dir, ['gate', 'pre-pr']).json.form_debt[0].phase, '1');
  });
  test('a claim with missing work on disk is a product gap, never debt (H1)', () => {
    const dir = project(ROAD, {});
    const rec = gsd(dir, ['roadmap', 'record', '--phase', '1', '--result', JSON.stringify({ status: 'gaps_found', gap_kind: 'format' })]).json;
    assert.strictEqual(rec.action, 'gap_cycle');
    const blocked = gsd(dir, ['roadmap', 'record', '--phase', '2', '--result', JSON.stringify({ status: 'blocked', reason: 'form_gate' })]).json;
    assert.strictEqual(blocked.action, 'park');
    assert.notStrictEqual(gsd(dir, ['roadmap', 'next']).json.phase, '2');
  });
  test('disk truth complete (no form items) is not debt', () => {
    const dir = project(ROAD, {});
    writeEvidence(dir, 1);
    tick(dir);
    const rec = gsd(dir, ['roadmap', 'record', '--phase', '1', '--result', JSON.stringify({ status: 'completed' })]).json;
    assert.deepStrictEqual([rec.action, rec.form_debt], ['complete', undefined]);
  });
});

describe('U6 resume_state', () => {
  test('decimal phases, out-of-order completion and a parked phase', () => {
    const dir = project([{ n: '1', name: 'one' }, { n: '1.1', name: 'ins', deps: 'Phase 1' }, { n: '2', name: 'two' }, { n: '3', name: 'three' }]);
    writeEvidence(dir, 2);
    completePhaseLikeWorkflow(dir, 2);
    append(dir, { type: 'phase_start', phase: '2' });
    append(dir, { type: 'phase_complete', phase: '2' });
    append(dir, { type: 'phase_start', phase: '1.1' });
    append(dir, { type: 'phase_parked', phase: '3' });
    const rs = gsd(dir, ['init', 'execute-roadmap']).json.resume_state;
    assert.deepStrictEqual(rs.completed_phases, ['2']);
    assert.deepStrictEqual(rs.started_incomplete, ['1.1']);
    assert.deepStrictEqual(rs.parked, ['3']);
  });
  test('a complete event with no disk truth is not completed', () => {
    const dir = project(ROAD);
    append(dir, { type: 'phase_start', phase: '1' });
    append(dir, { type: 'phase_complete', phase: '1' });
    const rs = gsd(dir, ['init', 'execute-roadmap']).json.resume_state;
    assert.deepStrictEqual(rs.completed_phases, []);
    assert.deepStrictEqual(rs.started_incomplete, ['1']);
  });
});

describe('U7 doctor fallbacks', () => {
  test('doctor with no manifest reports skipped', () => {
    const dir = project(ROAD);
    const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'gsd-home-'));
    dirs.push(home);
    const r = gsd(dir, ['doctor'], { HOME: home });
    assert.strictEqual(r.json.reason, 'no_manifest');
    assert.strictEqual(r.json.skipped, true);
  });
});

// Git spawns of one `roadmap next`: a `git` shim on PATH logs `$1 $2` per call, then runs the real git.
const REAL_GIT = process.env.PATH.split(path.delimiter).map((d) => path.join(d, 'git')).find((p) => fs.existsSync(p));
function gitSpawns(dir, args) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-gitbin-'));
  dirs.push(bin);
  const log = path.join(bin, 'calls.log');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$1 $2" >> "${log}"\nexec "${REAL_GIT}" "$@"\n`, { mode: 0o755 });
  const json = gsd(dir, args, { PATH: `${bin}${path.delimiter}${process.env.PATH}` }).json;
  const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf-8').split('\n').filter(Boolean) : [];
  return { json, counts: lines.reduce((m, l) => ({ ...m, [l]: (m[l] || 0) + 1 }), {}) };
}
const total = (counts) => Object.values(counts).reduce((sum, n) => sum + n, 0);
function bigProject(n) {
  const phases = Array.from({ length: n }, (_, i) => ({ n: String(i + 1), name: `p${i + 1}`, deps: i === 0 ? 'None' : `Phase ${i}` }));
  const dir = project(phases, { parallel: { max_phases: 2 } });
  for (let i = 1; i <= n; i++) {
    if (i <= 3) { writeEvidence(dir, i); completePhaseLikeWorkflow(dir, i); } else writeEvidence(dir, i, { verification: null, outcome: false });
  }
  return dir;
}

describe('roadmap next reads git history once per process', () => {
  test('one git log HEAD feeds every phase; the answer is the same on 5 and 60 phases', (t) => {
    const small = gitSpawns(bigProject(5), ['roadmap', 'next', '--start']);
    const t0 = Date.now();
    const large = gitSpawns(bigProject(60), ['roadmap', 'next', '--start']);
    t.diagnostic(`60-phase roadmap next: ${Date.now() - t0} ms incl. fixture`);
    t.diagnostic(`git spawns: 5 phases ${total(small.counts)}, 60 phases ${total(large.counts)}`);
    assert.strictEqual(small.json.action, 'spawn_coordinator');
    assert.strictEqual(small.json.phase, '4');
    assert.deepStrictEqual(small.json.phases.map((p) => p.phase), ['4']);
    assert.strictEqual(large.json.phase, small.json.phase);
    assert.deepStrictEqual(large.json.phases.map((p) => p.phase), small.json.phases.map((p) => p.phase));
    assert.strictEqual(small.counts['log HEAD'], 1);
    assert.strictEqual(large.counts['log HEAD'], 1);
    assert.strictEqual(total(large.counts), total(small.counts));
    assert.strictEqual(large.counts['rev-parse --git-common-dir'], 1);
    assert.strictEqual(small.counts['rev-parse --git-common-dir'], 1);
    const probeSmall = gitSpawns(bigProject(5), ['roadmap', 'next']);
    const probeLarge = gitSpawns(bigProject(60), ['roadmap', 'next']);
    assert.strictEqual(total(probeLarge.counts), total(probeSmall.counts));
  });
});
