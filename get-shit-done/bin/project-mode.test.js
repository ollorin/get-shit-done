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
const riskProject = (mode) => setConfig({ project: { risk_domains: ['auth'], ...(mode ? { mode } : {}) } });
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

  test('a plan whose frontmatter cannot be parsed fails closed to standard with a notice naming it', () => {
    setConfig({ project: { mode: 'mvp' } });
    const phaseDir = '.planning/phases/70-x';
    write(`${phaseDir}/70-01-PLAN.md`, '---\nscope_exit: false\n---\n# Plan\n');
    write(`${phaseDir}/70-02-PLAN.md`, '---\nscope_exit: [true\n---\n# Plan\n');
    const r = rigour.resolveProjectMode(dir, phaseDir);
    assert.strictEqual(r.project_mode, 'standard');
    assert.ok(r.project_mode_notice.includes('70-02-PLAN.md has unparseable frontmatter'));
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

describe('init, budget status and config-set carry the project mode', () => {
  const RISK = '**Risk domains:** auth';
  const planInit = () => json(['init', 'plan-phase', '1', '--legacy']);
  const execInit = () => json(['init', 'execute-phase', '1', '--legacy']);
  const setRoad = (body) => write('.planning/ROADMAP.md', road(body));

  test('project_mode per config value; an unknown value adds a notice on stderr', () => {
    assert.strictEqual(planInit().project_mode, 'standard');
    setConfig({ project: { mode: 'standard' } });
    assert.strictEqual(execInit().project_mode, 'standard');
    setConfig({ project: { mode: 'mvp' } });
    assert.strictEqual(execInit().project_mode, 'mvp');
    setConfig({ project: { mode: 'mvpp' } });
    const out = run(['init', 'execute-phase', '1', '--legacy', '--raw']);
    const o = JSON.parse(out.stdout);
    assert.strictEqual(o.project_mode, 'standard');
    assert.ok(o.project_mode_notice.includes('"mvpp"'));
    assert.ok(out.stderr.includes('Notice:'));
  });

  test('mvp init carries the reduced pipeline and the 45 minute budget; standard does not', () => {
    setConfig({ project: { mode: 'mvp' } });
    const o = planInit();
    assert.strictEqual(o.mvp_pipeline.plan_check_rounds, 1);
    assert.strictEqual(o.mvp_pipeline.test_steward, false);
    assert.strictEqual(o.risk_policy, undefined);
    assert.strictEqual(o.budget_wall_minutes, 45);
    setConfig({});
    const std = planInit();
    assert.strictEqual(std.budget_wall_minutes, 90);
    assert.strictEqual(std.mvp_pipeline, undefined);
  });

  test('a risk phase in mvp has the 75 minute budget and the risk policy with second_pass false', () => {
    setRoad(RISK);
    riskProject('mvp');
    const o = execInit();
    assert.strictEqual(o.budget_wall_minutes, 75);
    assert.strictEqual(o.risk_policy.second_pass, false);
    setConfig({ project: { risk_domains: ['auth'] } });
    const std = execInit();
    assert.strictEqual(std.budget_wall_minutes, 150);
    assert.strictEqual(std.risk_policy, undefined);
  });

  test('standard output differs from mvp only by mvp_pipeline and risk_policy keys', () => {
    setConfig({ project: { mode: 'mvp' } });
    const mvpKeys = Object.keys(execInit()).filter((k) => k !== 'mvp_pipeline');
    setConfig({});
    const stdKeys = Object.keys(execInit());
    assert.deepStrictEqual(stdKeys, mvpKeys);
  });

  test('auto mode is independent of the project mode', () => {
    setConfig({ mode: 'yolo', project: { mode: 'mvp' } });
    const yolo = execInit();
    assert.strictEqual(yolo.auto_mode, true);
    assert.strictEqual(yolo.project_mode, 'mvp');
    setConfig({ mode: 'interactive', project: { mode: 'mvp' } });
    const interactive = execInit();
    assert.strictEqual(interactive.auto_mode, false);
    assert.strictEqual(interactive.project_mode, 'mvp');
  });

  test('a budget override is kept in mvp; the sizer notice compares to the mvp default', () => {
    setConfig({ project: { mode: 'mvp' }, workflow: { budget: { standard: { wall_minutes: 100 } } } });
    const o = planInit();
    assert.strictEqual(o.budget_wall_minutes, 100);
    assert.ok(o.sizer_notice.some((n) => n.includes('2.2x the standard default 45')));
    setConfig({ project: { mode: 'standard' }, workflow: { budget: { standard: { wall_minutes: 100 } } } });
    assert.deepStrictEqual(planInit().sizer_notice, []);
  });

  test('budget status uses the mode default', () => {
    setConfig({ project: { mode: 'mvp' } });
    assert.strictEqual(json(['budget', 'status', '--phase', '1']).budget_wall_minutes, 45);
    setConfig({});
    assert.strictEqual(json(['budget', 'status', '--phase', '1']).budget_wall_minutes, 90);
  });

  test('config-set project.mode accepts only standard or mvp', () => {
    setConfig({ project: { slug: 'demo' } });
    const before = fs.readFileSync(path.join(dir, '.planning', 'config.json'), 'utf8');
    const bad = run(['config-set', 'project.mode', 'mvpp']);
    assert.strictEqual(bad.status, 1);
    assert.ok(bad.stderr.includes('project.mode must be standard or mvp'));
    assert.strictEqual(fs.readFileSync(path.join(dir, '.planning', 'config.json'), 'utf8'), before);
    assert.strictEqual(run(['config-set', 'project.mode', 'mvp']).status, 0);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, '.planning', 'config.json'), 'utf8')).project.mode, 'mvp');
  });
});

const formRun = (phase = '1') => json(['verify', 'form', phase]);
const formCodes = (phase) => formRun(phase).errors.map((e) => e.check);
const PLAN_FM = 'phase: 01\nplan: 01\nplan_stamp: abc123\nfiles_modified:\n  - src/a.js\n';
const planText = ({ fm = '', objective = 'Objective.', action = 'Build the thing.', tail = '' } = {}) =>
  `---\n${PLAN_FM}${fm}---\n# Plan\n\n<objective>\n${objective}\n</objective>\n\n<tasks>\n<task tier="haiku">\n<name>t</name>\n<action>${action}</action>\n</task>\n</tasks>\n${tail}`;
const writePlan = (text) => write('.planning/phases/01-one/01-01-PLAN.md', text);
const setRisk = (line) => write('.planning/ROADMAP.md', road(line));

describe('verify form: MVP plan checks (D-c9573e)', () => {
  test('a risk phase in mvp needs a Threat model section; standard does not', () => {
    setRisk('**Risk domains:** auth');
    riskProject('mvp');
    writePlan(planText());
    assert.ok(formCodes().includes('threat_model_section_missing'));
    writePlan(planText({ tail: '\n## Threat model\nAbuse case and control per flow.\n' }));
    assert.ok(!formCodes().includes('threat_model_section_missing'));
    riskProject(null);
    writePlan(planText());
    assert.ok(!formCodes().includes('threat_model_section_missing'));
  });

  test('a plan naming a password hash or card primitive needs scope_exit: true in mvp', () => {
    setRisk('**Risk domains:** none');
    setConfig({ project: { mode: 'mvp' } });
    writePlan(planText({ action: 'Hash passwords with bcrypt.' }));
    assert.ok(formCodes().includes('scope_exit_unflagged'));
    writePlan(planText({ fm: 'scope_exit: true\n', action: 'Hash passwords with bcrypt.' }));
    assert.ok(!formCodes().includes('scope_exit_unflagged'));
    assert.strictEqual(json(['init', 'plan-phase', '1', '--legacy']).project_mode, 'standard');
    assert.ok(run(['init', 'plan-phase', '1', '--legacy', '--raw']).stderr.includes('01-01-PLAN.md'));
    writePlan(planText({ action: 'Hash passwords with a salted sha256 digest.' }));
    assert.ok(!formCodes().includes('scope_exit_unflagged'));
  });

  test('the term scan reads task actions only, and a word that only contains a term does not match', () => {
    setRisk('**Risk domains:** none');
    setConfig({ project: { mode: 'mvp' } });
    writePlan(planText({ objective: 'No card number touches our server.', action: 'Render the page.' }));
    assert.ok(!formCodes().includes('scope_exit_unflagged'));
    writePlan(planText({ action: 'No card number touches our server.' }));
    assert.ok(formCodes().includes('scope_exit_unflagged'));
    writePlan(planText({ action: 'Use the scryptic helper.' }));
    assert.ok(!formCodes().includes('scope_exit_unflagged'));
  });
});

describe('the review gate and phase complete in MVP', () => {
  const { makeProject, gsd, writeEvidence, phaseDir: fixturePhaseDir } = require('../../tests/helpers/roadmap-fixture.js');
  const fs2 = require('fs');
  const mvpProject = (mode) => {
    const d = makeProject([{ n: '1', name: 'one' }], { project: { mode, risk_domains: ['auth'] } });
    fs2.writeFileSync(path.join(d, '.planning', 'ROADMAP.md'), road('**Risk domains:** auth').replace('**Goal**: g', '**Goal:** g'));
    return d;
  };
  const review = (d, passes) => fs2.writeFileSync(path.join(fixturePhaseDir(d, 1), '01-REVIEW.md'), `---\nopen_critical_high: 0\npasses: ${passes}\n---\n| id | sev | state | owner |\n`);
  // The final review gate runs only when code outside .planning/ changed: the code commit is tagged with the phase.
  const withCode = (d, n, opts) => { fs2.mkdirSync(path.join(d, 'src'), { recursive: true }); fs2.writeFileSync(path.join(d, 'src', 'a.js'), 'x\n'); return writeEvidence(d, n, opts); };
  const needsPass2 = (out) => out.split('needs pass 2').length - 1;

  test('mvp risk phase: one pass passes the gate; standard and an unknown value still need pass 2', () => {
    const d = mvpProject('mvp');
    withCode(d, 1, { verification: 'passed' });
    review(d, 1);
    assert.strictEqual(needsPass2(gsd(d, ['verify', 'phase-gate', '1']).out), 0);
    fs2.writeFileSync(path.join(d, '.planning', 'config.json'), JSON.stringify({ project: { mode: 'mvpp', risk_domains: ['auth'] } }));
    assert.strictEqual(needsPass2(gsd(d, ['verify', 'phase-gate', '1']).out), 1);
  });

  test('phase complete still refuses without a passed VERIFICATION in mvp', () => {
    const d = mvpProject('mvp');
    withCode(d, 1, { verification: null });
    const refused = gsd(d, ['phase', 'complete', '1']);
    assert.strictEqual(refused.rc, 1);
    assert.ok(refused.out.includes('VERIFICATION.md not found'));
    const d2 = mvpProject('mvp');
    withCode(d2, 1, { verification: 'passed' });
    review(d2, 1);
    assert.ok(!gsd(d2, ['phase', 'complete', '1']).out.includes('VERIFICATION.md not found'));
  });
});

// Shipped prose: the workflows and agents branch on the init fields, and these rows pin the sentences that say so.
describe('70-02 MVP wiring: plan side (shipped text)', () => {
  const root = path.join(__dirname, '..', '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const LINE = 'Phase {N}: mode {project_mode}, rigour {rigour}, risk domains: {names | none}, budget {budget_wall_minutes} min';
  const section = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));
  const lineWith = (text, needle) => text.split('\n').find((l) => l.includes(needle)) || '';

  test('the first line names the mode in rigour.md and plan-phase.md; the rigour-only line is gone from both', () => {
    for (const rel of ['get-shit-done/references/rigour.md', 'get-shit-done/workflows/plan-phase.md']) {
      const text = read(rel);
      assert.ok(text.includes(LINE), rel);
      assert.ok(!text.includes('Phase {N}: rigour'), rel);
    }
  });

  test('rigour.md has one MVP section that names the init fields and the D-c9573e risk flow', () => {
    const text = read('get-shit-done/references/rigour.md');
    const mvp = section(text, '## MVP mode', '## Rules for every phase');
    assert.match(mvp, /project_mode/);
    assert.match(mvp, /mvp_pipeline/);
    assert.match(mvp, /## Threat model/);
    assert.match(mvp, /scope_exit: true/);
  });

  test('plan-phase MVP branch is keyed on init fields, runs one plan-check round and re-runs init after the planner', () => {
    const text = read('get-shit-done/workflows/plan-phase.md');
    const branch = lineWith(text, '**MVP branches (`project_mode` is `mvp`):**');
    assert.match(branch, /project_mode/);
    assert.match(branch, /one round/);
    assert.match(branch, /re-run `init plan-phase`/);
    assert.doesNotMatch(text, /config get project\.mode/);
  });

  test('plan-checker Dimension 13 blocks a risk MVP plan without a threat model or an unflagged scope exit', () => {
    const dim = section(read('agents/gsd-plan-checker.md'), '## Dimension 13: Threat Model', '## Dimension 14');
    assert.match(dim, /project_mode: mvp/);
    assert.match(dim, /threat-model section/);
    assert.match(dim, /scope_exit/);
  });

  test('plan-checker: the MVP clause replaces T0 in Dimension 13 and in Check 8-T4 #3; the standard T0 rule stays', () => {
    const text = read('agents/gsd-plan-checker.md');
    const t0 = lineWith(text, 'Tag every behaviour on a risk-domain path T0');
    assert.ok(t0.length > 0);
    assert.match(t0, /replaced by/);
    assert.match(t0, /T0/);
    assert.match(section(text, '## Dimension 13: Threat Model', '## Dimension 14'), /replaced by/);
    assert.match(section(text, '## Dimension 13: Threat Model', '## Dimension 14'), /T0/);
  });

  test('the coordinator skips discuss in MVP as it does for spike', () => {
    assert.match(read('agents/gsd-phase-coordinator.md'), /MVP \(`project_mode` mvp\) phases: no discuss step/);
  });
});

describe('70-02 MVP wiring: execute side and verifier (shipped text)', () => {
  const root = path.join(__dirname, '..', '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const stepBody = (text, name) => {
    const start = text.indexOf(`<step name="${name}">`);
    return text.slice(start, text.indexOf('</step>', start));
  };
  const lineWith = (text, needle) => text.split('\n').find((l) => l.includes(needle)) || '';

  test('each skipped execute step names project_mode; mechanical_gates still runs in MVP', () => {
    const text = read('get-shit-done/workflows/execute-phase.md');
    for (const name of ['post_phase_ux_sweep', 'docs_update', 'test_steward', 'demo_script']) {
      assert.match(stepBody(text, name), /project_mode/, name);
    }
    assert.doesNotMatch(stepBody(text, 'mechanical_gates'), /project_mode/);
  });

  test('the final review is one pass in MVP, and the risk add-on pass 2 is not in MVP', () => {
    const passes = lineWith(read('get-shit-done/workflows/execute-phase.md'), '**Passes.**');
    assert.match(passes, /not in MVP/);
  });

  test('the verifier prompt carries the init risk_policy field, keyed as the init emits it', () => {
    const text = read('get-shit-done/workflows/execute-phase.md');
    assert.match(stepBody(text, 'verify_phase_goal'), /risk_policy: \{risk_policy\}/);
    assert.doesNotMatch(text, /mvp_pipeline\.risk_policy/);
  });

  test('the verifier flags a missing real-stack integration test as a HIGH finding on the MVP line', () => {
    const text = read('agents/gsd-verifier.md');
    const mvp = lineWith(text, 'MVP risk phase');
    assert.match(mvp, /integration test/);
    assert.match(mvp, /HIGH finding/);
  });

  test('the verifier threat source is the plan threat-model section in MVP and the file otherwise', () => {
    const text = read('agents/gsd-verifier.md');
    const addons = lineWith(text, 'Risk-domain add-ons (dispatch field');
    assert.match(addons, /threat-model section/);
    assert.match(addons, /\{N\}-THREAT-MODEL\.md/);
  });

  test('the verifier preamble stays within its prompt budget', () => {
    const { measurePreamble } = require('./prompt-budget.js');
    const budget = JSON.parse(read('get-shit-done/config/prompt-budgets.json'))['agents/gsd-verifier.md'];
    assert.ok(measurePreamble(path.join(root, 'agents', 'gsd-verifier.md')).estimatedTokens <= budget);
  });
});

describe('70-02 mode question at init (shipped text and the value it writes)', () => {
  const root = path.join(__dirname, '..', '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

  test('new-project 4.5 asks the Normal / MVP question, writes project.mode, and decides it in auto mode from the idea document', () => {
    const q = read('get-shit-done/workflows/new-project.md').split('\n').find((l) => l.includes('config-set project.mode')) || '';
    assert.match(q, /Normal \(Recommended\)/);
    assert.match(q, /`MVP`/);
    assert.match(q, /idea document/);
    assert.match(q, /standard/);
  });

  test('init-project asks only the mode question when context is complete and project.mode is unset', () => {
    assert.match(read('commands/gsd/init-project.md'), /mode question/);
  });

  test('the value the mode question writes is the one init reads back', () => {
    setConfig({ project: { slug: 'demo' } });
    assert.strictEqual(run(['config-set', 'project.mode', 'mvp']).status, 0);
    assert.strictEqual(json(['init', 'plan-phase', '1', '--legacy']).project_mode, 'mvp');
    assert.strictEqual(run(['config-set', 'project.mode', 'standard']).status, 0);
    assert.strictEqual(json(['init', 'plan-phase', '1', '--legacy']).project_mode, 'standard');
  });
});

describe('73-01 init new-milestone and execute-roadmap carry project_mode', () => {
  const initNm = () => json(['init', 'new-milestone', '--legacy']);
  const initEr = () => json(['init', 'execute-roadmap', '--legacy']);

  test('init new-milestone: standard with no project.mode, mvp with mvp, standard with mvpp', () => {
    assert.strictEqual(initNm().project_mode, 'standard');
    setConfig({ project: { mode: 'mvp' } });
    assert.strictEqual(initNm().project_mode, 'mvp');
    setConfig({ project: { mode: 'mvpp' } });
    assert.strictEqual(initNm().project_mode, 'standard');
  });
  test('init execute-roadmap: standard with no project.mode, mvp with mvp, standard with mvpp', () => {
    assert.strictEqual(initEr().project_mode, 'standard');
    setConfig({ project: { mode: 'mvp' } });
    assert.strictEqual(initEr().project_mode, 'mvp');
    setConfig({ project: { mode: 'mvpp' } });
    assert.strictEqual(initEr().project_mode, 'standard');
  });
});
