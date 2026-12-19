'use strict';
// Switching project.mode: a phase_start pins the mode it started under (D-d35hge); a phase with no pin reads config live.
const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const rigour = require('./rigour.js');
const { makeProject, gsd, writeEvidence, completePhaseLikeWorkflow, phaseDir } = require('../../tests/helpers/roadmap-fixture.js');
const { getHistory, appendEvent } = require('./execution-log.js');

const TOOL = path.join(__dirname, 'gsd-tools.js');
const setConfig = (dir, cfg) => fs.writeFileSync(path.join(dir, '.planning', 'config.json'), JSON.stringify(cfg));
const plain = (dir, args) => spawnSync('node', [TOOL, ...args, '--raw'], { cwd: dir, encoding: 'utf8', env: { ...process.env, GSD_LEGACY: '1', GSD_AUTONOMOUS: '' } });
const starts = (dir, key) => getHistory(dir).filter((e) => e.type === 'phase_start' && String(e.phase) === key);
const PHASES = [{ n: '1', name: 'one' }, { n: '2', name: 'two', deps: 'Phase 1' }];

describe('phase start pins the mode', () => {
  test('a switch takes effect at the next phase start, and each phase keeps its own pin', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    writeEvidence(dir, 1);
    completePhaseLikeWorkflow(dir, 1);
    setConfig(dir, { project: { mode: 'standard' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    assert.strictEqual(starts(dir, '1')[0].project_mode, 'mvp');
    assert.strictEqual(starts(dir, '2')[0].project_mode, 'standard');
    assert.strictEqual(gsd(dir, ['init', 'plan-phase', '1']).json.project_mode, 'mvp');
    assert.strictEqual(gsd(dir, ['init', 'plan-phase', '2']).json.project_mode, 'standard');
  });

  test('a config edit made after a phase started does not change that phase', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    setConfig(dir, { project: { mode: 'standard' } });
    const init = gsd(dir, ['init', 'execute-phase', '1']).json;
    assert.strictEqual(init.project_mode, 'mvp');
    assert.ok(init.mvp_pipeline, 'running MVP phase keeps the mvp_pipeline');
  });

  test('scope_exit still forces standard on a pinned mvp phase, with the notice', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    const pd = phaseDir(dir, 1);
    fs.writeFileSync(path.join(pd, '01-01-PLAN.md'), '---\nscope_exit: true\n---\n# Plan\n');
    const init = gsd(dir, ['init', 'plan-phase', '1']).json;
    assert.strictEqual(init.project_mode, 'standard');
    assert.match(init.project_mode_notice, /scope_exit/);
  });

  test('a config edit made before a phase starts gives that phase standard', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    setConfig(dir, { project: { mode: 'standard' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    assert.strictEqual(starts(dir, '1')[0].project_mode, 'standard');
  });

  test('a resumed start is not pinned again and keeps the original pin', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    setConfig(dir, { project: { mode: 'standard' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    gsd(dir, ['roadmap', 'next', '--start']);
    const pinned = starts(dir, '1').filter((e) => e.project_mode !== undefined);
    assert.strictEqual(pinned.length, 1);
    assert.strictEqual(pinned[0].project_mode, 'mvp');
    assert.strictEqual(gsd(dir, ['init', 'plan-phase', '1']).json.project_mode, 'mvp');
  });

  test('a parked phase restarted without a checkpoint re-pins the current mode', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    appendEvent(dir, { type: 'phase_parked', phase: '1', reason: 'test' });
    setConfig(dir, { project: { mode: 'standard' } });
    gsd(dir, ['roadmap', 'next', '--start', '--retry-parked']);
    const pins = starts(dir, '1').filter((e) => e.project_mode !== undefined).map((e) => e.project_mode);
    assert.deepStrictEqual(pins, ['mvp', 'standard']);
  });

  test('a parked phase resumed from its checkpoint keeps its original pin', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    appendEvent(dir, { type: 'phase_parked', phase: '1', reason: 'test' });
    phaseDir(dir, 1);
    gsd(dir, ['phase', 'checkpoint', '1', '--step', 'verify', '--status', 'passed']);
    setConfig(dir, { project: { mode: 'standard' } });
    gsd(dir, ['roadmap', 'next', '--start', '--retry-parked']);
    const resumed = starts(dir, '1').filter((e) => e.resumed === true);
    assert.strictEqual(resumed.length, 1);
    assert.strictEqual(resumed[0].project_mode, undefined);
    assert.strictEqual(gsd(dir, ['init', 'plan-phase', '1']).json.project_mode, 'mvp');
  });

  test('an unreadable store falls back to live config with one stderr notice', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    fs.writeFileSync(path.join(dir, '.git', 'gsd-state.db'), 'not a database');
    setConfig(dir, { project: { mode: 'standard' } });
    const out = plain(dir, ['init', 'plan-phase', '1']);
    assert.strictEqual(JSON.parse(out.stdout).project_mode, 'standard');
    assert.strictEqual((out.stderr.match(/Notice: run log unreadable/g) || []).length, 1);
  });

  test('a project with no roadmap start reads config live and creates no store', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    assert.strictEqual(JSON.parse(plain(dir, ['init', 'plan-phase', '1']).stdout).project_mode, 'mvp');
    setConfig(dir, { project: { mode: 'standard' } });
    assert.strictEqual(JSON.parse(plain(dir, ['init', 'plan-phase', '1']).stdout).project_mode, 'standard');
    assert.strictEqual(fs.existsSync(path.join(dir, '.git', 'gsd-state.db')), false);
  });
});

describe('pinnedMode', () => {
  const ev = [
    { type: 'phase_start', phase: '1', project_mode: 'mvp' },
    { type: 'phase_start', phase: '2', project_mode: 'standard' },
    { type: 'phase_start', phase: '3' },
  ];

  test('reads the pin of the phase; undefined when the phase has none', () => {
    assert.strictEqual(rigour.pinnedMode(ev, '1'), 'mvp');
    assert.strictEqual(rigour.pinnedMode(ev, '2'), 'standard');
    assert.strictEqual(rigour.pinnedMode(ev, '3'), undefined);
    assert.strictEqual(rigour.pinnedMode(ev, '01'), 'mvp');
  });

  test('the latest pinned start wins', () => {
    const later = [...ev, { type: 'phase_start', phase: '1', project_mode: 'standard' }];
    assert.strictEqual(rigour.pinnedMode(later, '1'), 'standard');
  });
});

const CHAIN = [{ n: '1', name: 'one' }, { n: '2', name: 'two', deps: 'Phase 1' }, { n: '3', name: 'three', deps: 'Phase 2' }];
const planFile = (dir, n, body = '') => {
  const padded = String(n).padStart(2, '0');
  const text = `---\nphase: ${padded}\nplan_stamp: abc123\nfiles_modified:\n  - src/feature.js\n---\n# Plan\n\n<task tier="haiku"><name>build</name></task>\n${body}`;
  fs.writeFileSync(path.join(phaseDir(dir, n), `${padded}-01-PLAN.md`), text);
};
const HEADING = '\n## Carried-over MVP coverage\n\n- checkout flow: MVP-level test only\n';

describe('mvp_carryover', () => {
  test('only the first standard phase after an MVP phase carries the MVP keys', () => {
    const dir = makeProject(CHAIN, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    writeEvidence(dir, 1);
    completePhaseLikeWorkflow(dir, 1);
    setConfig(dir, { project: { mode: 'standard' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    writeEvidence(dir, 2);
    completePhaseLikeWorkflow(dir, 2);
    gsd(dir, ['roadmap', 'next', '--start']);
    assert.deepStrictEqual(gsd(dir, ['init', 'plan-phase', '2']).json.mvp_carryover, ['1']);
    assert.strictEqual(gsd(dir, ['init', 'plan-phase', '3']).json.mvp_carryover, undefined);
    assert.strictEqual(gsd(dir, ['init', 'plan-phase', '1']).json.mvp_carryover, undefined);
  });

  test('a project that never ran MVP has no mvp_carryover key on any init', () => {
    const dir = makeProject(PHASES);
    gsd(dir, ['roadmap', 'next', '--start']);
    writeEvidence(dir, 1);
    completePhaseLikeWorkflow(dir, 1);
    gsd(dir, ['roadmap', 'next', '--start']);
    const plan = gsd(dir, ['init', 'plan-phase', '2']).json;
    assert.strictEqual(plan.project_mode, 'standard');
    assert.strictEqual('mvp_carryover' in plan, false);
    assert.strictEqual('mvp_carryover' in gsd(dir, ['init', 'execute-phase', '2']).json, false);
  });

  test('form check fails a carryover phase whose plans lack the section, and passes with it', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    writeEvidence(dir, 1);
    completePhaseLikeWorkflow(dir, 1);
    setConfig(dir, { project: { mode: 'standard' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    planFile(dir, 2);
    const missing = gsd(dir, ['verify', 'form', '2']);
    assert.strictEqual(missing.rc, 1);
    assert.ok(missing.json.errors.some((e) => e.check === 'carryover_section_missing'));
    planFile(dir, 2, HEADING);
    const present = gsd(dir, ['verify', 'form', '2']);
    assert.strictEqual(present.json.errors.some((e) => e.check === 'carryover_section_missing'), false);
  });

  test('a gap-closure plan passes when an already executed plan carries the section', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    writeEvidence(dir, 1);
    completePhaseLikeWorkflow(dir, 1);
    setConfig(dir, { project: { mode: 'standard' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    planFile(dir, 2, HEADING);
    fs.writeFileSync(path.join(phaseDir(dir, 2), '02-01-SUMMARY.md'), '# done\n');
    fs.writeFileSync(path.join(phaseDir(dir, 2), '02-02-PLAN.md'), fs.readFileSync(path.join(phaseDir(dir, 2), '02-01-PLAN.md'), 'utf8').replace(HEADING, ''));
    const res = gsd(dir, ['verify', 'form', '2']);
    assert.strictEqual(res.json.errors.some((e) => e.check === 'carryover_section_missing'), false);
  });

  test('a phase that is not a carryover needs no section', () => {
    const dir = makeProject(PHASES, { project: { mode: 'mvp' } });
    gsd(dir, ['roadmap', 'next', '--start']);
    planFile(dir, 1);
    assert.strictEqual(gsd(dir, ['verify', 'form', '1']).rc, 0);
  });
});

describe('mvpCarryover', () => {
  const starts = [{ type: 'phase_start', phase: '1', project_mode: 'mvp' }, { type: 'phase_start', phase: '2', project_mode: 'standard' }];

  test('lists the MVP phases before the first standard phase after them', () => {
    assert.deepStrictEqual(rigour.mvpCarryover(starts, '2', 'standard'), ['1']);
    assert.strictEqual(rigour.mvpCarryover(starts, '3', 'standard'), null);
  });

  test('keys sort numerically, not lexically', () => {
    const many = [{ type: 'phase_start', phase: '10', project_mode: 'mvp' }, { type: 'phase_start', phase: '2', project_mode: 'mvp' }, { type: 'phase_start', phase: '11', project_mode: 'standard' }];
    assert.deepStrictEqual(rigour.mvpCarryover(many, '11', 'standard'), ['2', '10']);
  });

  test('null for an mvp-resolved phase, a scope-exit phase (own pin mvp) and an empty set', () => {
    assert.strictEqual(rigour.mvpCarryover(starts, '2', 'mvp'), null);
    assert.strictEqual(rigour.mvpCarryover([starts[0], { type: 'phase_start', phase: '2', project_mode: 'mvp' }], '2', 'standard'), null);
    assert.strictEqual(rigour.mvpCarryover([], '2', 'standard'), null);
  });
});

describe('shipped prose', () => {
  const ROOT = path.join(__dirname, '..', '..');
  const text = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const section = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from) + 1));
  const PLAN_PHASE = 'get-shit-done/workflows/plan-phase.md';

  test('the MVP section of rigour.md documents the switch and the carryover', () => {
    const rigourMd = text('get-shit-done/references/rigour.md');
    assert.match(rigourMd, /mvp_carryover/);
    assert.match(rigourMd, /Carried-over MVP coverage/);
    assert.match(rigourMd, /next phase start/);
    assert.match(rigourMd, /execute-roadmap run/);
  });

  test('the planner and checker prompts carry mvp_carryover; the shared parse line does not', () => {
    const src = text(PLAN_PHASE);
    assert.match(section(src, '## 8. Spawn gsd-planner', '## 8b.'), /mvp_carryover/);
    assert.match(section(src, '## 10. Spawn gsd-plan-checker', '## 11.'), /mvp_carryover/);
    const parse = src.split('\n').find((l) => l.startsWith('Parse JSON for'));
    assert.strictEqual(parse.includes('mvp_carryover'), false);
  });

  test('the plan checker names the carryover dimension', () => {
    assert.match(text('agents/gsd-plan-checker.md'), /dimension: carryover/);
  });

  test('the agnostic lint passes on the edited prose', () => {
    const r = spawnSync('node', [path.join(ROOT, 'scripts', 'agnostic-lint.js'), 'check'], { cwd: ROOT, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  });
});
