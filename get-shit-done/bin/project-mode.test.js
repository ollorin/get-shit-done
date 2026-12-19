'use strict';
// Project mode (project.mode standard | mvp): resolution, init fields, budget, form checks, review pass count, phase complete.
const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const rigour = require('./rigour.js');
const b = require('./phase-budget.js');

const TOOL = path.join(__dirname, 'gsd-tools.js');
let dir;
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const setConfig = (cfg) => write('.planning/config.json', typeof cfg === 'string' ? cfg : JSON.stringify(cfg));
const run = (args) => spawnSync('node', [TOOL, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GSD_LEGACY: '1', GSD_AUTONOMOUS: '' } });
const json = (args) => JSON.parse(run([...args, '--raw']).stdout);
const road = (body) => `# Roadmap\n\n### Phase 1: One\n**Goal**: g\n${body}\n`;
const MVP_PIPELINE = { discuss: false, research_max: 1, plan_check_rounds: 1, test_steward: false, docs_update: false, demo_script: false, ux_sweep: false, final_review_passes: 1 };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-mode-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  write('.planning/ROADMAP.md', road(''));
  write('.planning/STATE.md', '# s\n');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('resolveProjectMode', () => {
  test('mvp is selected only by the exact value mvp', () => {
    setConfig({ project: { mode: 'mvp' } });
    assert.deepStrictEqual(rigour.resolveProjectMode(dir, null), { project_mode: 'mvp', project_mode_notice: null });
  });

  test('absent, standard and unreadable config read standard without a notice', () => {
    const standard = { project_mode: 'standard', project_mode_notice: null };
    assert.deepStrictEqual(rigour.resolveProjectMode(dir, null), standard);
    setConfig({ project: { mode: 'standard' } });
    assert.deepStrictEqual(rigour.resolveProjectMode(dir, null), standard);
    setConfig('{not json');
    assert.deepStrictEqual(rigour.resolveProjectMode(dir, null), standard);
  });

  test('an unknown value reads standard and its notice names the value', () => {
    for (const v of ['mvpp', 'MVP', true]) {
      setConfig({ project: { mode: v } });
      const r = rigour.resolveProjectMode(dir, null);
      assert.strictEqual(r.project_mode, 'standard', String(v));
      assert.ok(r.project_mode_notice.includes(JSON.stringify(v)), String(v));
    }
  });

  test('a plan with scope_exit: true turns an mvp phase to standard with a notice; scope_exit false stays mvp', () => {
    setConfig({ project: { mode: 'mvp' } });
    const phaseDir = '.planning/phases/70-x';
    write(`${phaseDir}/70-02-PLAN.md`, '---\nscope_exit: true\n---\n# Plan\n');
    const r = rigour.resolveProjectMode(dir, phaseDir);
    assert.strictEqual(r.project_mode, 'standard');
    assert.ok(r.project_mode_notice.includes('70-02-PLAN.md'));
    write(`${phaseDir}/70-02-PLAN.md`, '---\nscope_exit: false\n---\n# Plan\n');
    assert.deepStrictEqual(rigour.resolveProjectMode(dir, phaseDir), { project_mode: 'mvp', project_mode_notice: null });
  });
});

describe('projectModeFields', () => {
  const mvp = { project_mode: 'mvp', project_mode_notice: null };
  test('mvp adds the reduced pipeline, and the risk policy only with risk add-ons', () => {
    const plain = rigour.projectModeFields(mvp, false);
    assert.deepStrictEqual(Object.keys(plain).sort(), ['mvp_pipeline', 'project_mode']);
    assert.deepStrictEqual(plain.mvp_pipeline, MVP_PIPELINE);
    const risk = rigour.projectModeFields(mvp, true);
    assert.strictEqual(risk.risk_policy.mutants, false);
    assert.strictEqual(risk.risk_policy.second_pass, false);
    assert.strictEqual(risk.risk_policy.security_review, true);
  });

  test('standard carries only project_mode', () => {
    assert.deepStrictEqual(Object.keys(rigour.projectModeFields({ project_mode: 'standard', project_mode_notice: null }, true)), ['project_mode']);
  });
});

describe('MVP budget defaults', () => {
  test('mvp limits are 45 standard and 75 risk; workflow.budget still overrides; standard is unchanged', () => {
    assert.deepStrictEqual(b.budgetFields(dir, 'standard', 'mvp'), { budget_class: 'standard', budget_wall_minutes: 45 });
    assert.deepStrictEqual(b.budgetFields(dir, 'risk', 'mvp'), { budget_class: 'risk', budget_wall_minutes: 75 });
    setConfig({ workflow: { budget: { risk: { wall_minutes: 60 } } } });
    assert.strictEqual(b.budgetFields(dir, 'risk', 'mvp').budget_wall_minutes, 60);
    setConfig({});
    assert.strictEqual(b.budgetFields(dir, 'risk').budget_wall_minutes, 150);
  });
});

describe('project.mode is a known project key', () => {
  test('profile check does not warn about project.mode and still warns about project.bogus', () => {
    setConfig({ project: { slug: 'demo', owner_title: 'owner', risk_domains: ['auth'], ruling_topics: [], mode: 'mvp', bogus: 1 }, stack: { commands: { test_file: 'npm test -- {file}' } } });
    const warnings = json(['profile', 'check']).warnings;
    assert.ok(!warnings.includes('unknown key: project.mode'));
    assert.ok(warnings.includes('unknown key: project.bogus'));
  });
});
