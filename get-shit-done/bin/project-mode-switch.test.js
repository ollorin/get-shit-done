'use strict';
// Switching project.mode: a phase_start pins the mode it started under (D-d35hge); a phase with no pin reads config live.
const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const rigour = require('./rigour.js');
const { makeProject, gsd, writeEvidence, completePhaseLikeWorkflow, phaseDir } = require('../../tests/helpers/roadmap-fixture.js');
const { getHistory } = require('./execution-log.js');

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
