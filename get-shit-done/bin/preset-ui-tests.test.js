'use strict';

// The cost of UI tests (base preset): "why:" lines of a scope record, the time report after a run, and who gets the rule.
// tests/fixtures/ui-time holds recorded output with the project path replaced: a Playwright "list" report and
// "flutter test --machine" (Flutter 3.50.4).

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn, spawnSync } = require('child_process');
const { applyToConfig } = require('./project-registry.js');
const { doctorFindings, isBlocking } = require('./profile-defaults.js');
const { migrateConfig } = require('./profile-migrations.js');
const { NEW_SHAPE_CHECKS } = require('./project-profile-keys.js');
const { validateProfile } = require('./project-profile.js');
const { loadPreset, renderPreset } = require('./project-deploy-render.js');
const { render } = require('./decisions.js');

const BASE = path.join(__dirname, '..', 'presets', 'base');
const SCRIPTS = path.join(BASE, 'scripts');
const FIXTURES = path.join(__dirname, '..', '..', 'tests', 'fixtures', 'ui-time');
const PLAYWRIGHT = path.join(FIXTURES, 'playwright-list.txt');
const FLUTTER = path.join(FIXTURES, 'flutter-machine.jsonl');
const load = (name) => import(pathToFileURL(path.join(SCRIPTS, 'lib', name)).href);
const RULE = '.claude/rules/ui-test-cost.md';

const dirs = [];
afterEach(() => { while (dirs.length > 0) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });
const mkTmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-ui-tests-'));
  dirs.push(dir);
  return dir;
};

describe('why lines', () => {
  const SCOPED = ['e2e/a.spec.ts', 'integration_test/pay_test.dart', 'UITests/Login.swift'];
  const problems = async (text, scoped = SCOPED, changed = [...SCOPED, 'lib/pay.dart']) => (await load('why.mjs')).whyProblems(text, { scoped, changed });

  test('every reason form is accepted, several specs on one line, in any language', async () => {
    assert.deepStrictEqual(await problems('why: e2e/a.spec.ts UITests/Login.swift # changed\nwhy: integration_test/pay_test.dart # opens lib/pay.dart\n'), []);
    assert.deepStrictEqual(await problems('why: e2e/a.spec.ts # new\n', ['e2e/a.spec.ts']), []);
    assert.deepStrictEqual(await problems('base: HEAD\n', []), []);
  });

  test('each spec without a line is named', async () => {
    assert.deepStrictEqual(await problems('why: e2e/a.spec.ts # new\n'), ['2 spec(s) of the scope line have no "why:" line: integration_test/pay_test.dart, UITests/Login.swift']);
  });

  test('an unknown reason or a malformed line is a problem and explains nothing', async () => {
    for (const line of ['e2e/a.spec.ts # regression', 'e2e/a.spec.ts # newer', 'e2e/a.spec.ts # opens', 'e2e/a.spec.ts # opens a b', 'e2e/a.spec.ts new', '# new', '']) {
      const found = await problems(`why: ${line}\n`, ['e2e/a.spec.ts']);
      assert.strictEqual(found.length, 2, line);
      assert.match(found[0], /is not "why: <spec>/, line);
      assert.match(found[1], /no "why:" line: e2e\/a\.spec\.ts/, line);
    }
  });

  test('a reason the diff contradicts is a problem', async () => {
    assert.match((await problems('why: e2e/a.spec.ts # changed\n', ['e2e/a.spec.ts'], ['x']))[0], /did not touch that file/);
    assert.match((await problems('why: e2e/a.spec.ts # opens src/y.ts\n', ['e2e/a.spec.ts'], ['x']))[0], /"opens src\/y\.ts" names a path the diff did not change/);
  });

  test('stack.ui_tests: absent keys keep the old behaviour, a wrong type is an error here and in the profile check', async () => {
    const { parseUiTests } = await load('why.mjs');
    const shape = NEW_SHAPE_CHECKS.find(([k]) => k === 'stack.ui_tests')[1];
    assert.deepStrictEqual(parseUiTests(undefined).value, { requireWhy: false, slowSeconds: undefined });
    assert.deepStrictEqual(parseUiTests({ require_why: true, slow_test_seconds: 45 }).value, { requireWhy: true, slowSeconds: 45 });
    assert.deepStrictEqual(shape('stack.ui_tests', { require_why: true }), []);
    for (const bad of [{ require_why: 'yes' }, { slow_test_seconds: 0 }, { slow_test_seconds: '9' }, [], null, 'x']) {
      assert.strictEqual(parseUiTests(bad).ok, false, JSON.stringify(bad));
      assert.strictEqual(shape('stack.ui_tests', bad).length, 1, JSON.stringify(bad));
    }
  });
});

describe('time report', () => {
  const report = async (output, opts = {}) => (await load('ui-time.mjs')).timeReport(output, { root: '/work/app', ...opts });

  test('a Playwright list report: retries and projects count, a skipped test does not', async () => {
    assert.strictEqual(await report(fs.readFileSync(PLAYWRIGHT, 'utf8')), [
      'UI TIME 2.4 s in 6 test run(s) of 2 file(s), without load and build time:',
      '  2.4 s e2e/a.spec.js (4)', '  0.0 s e2e/sub/b.spec.js (2)', 'SLOW 0 over 30 s:',
    ].join('\n'));
  });

  test('flutter test --machine: loading, setUpAll and skipped tests are left out, paths are relative to the root', async () => {
    assert.strictEqual(await report(fs.readFileSync(FLUTTER, 'utf8')), [
      'UI TIME 1.9 s in 2 test run(s) of 2 file(s), without load and build time:',
      '  1.8 s test/save_test.dart (1)', '  0.1 s test/sub/conflict_test.dart (1)', 'SLOW 0 over 60 s:',
    ].join('\n'));
  });

  test('a test over the limit is listed, slowest first; the project limit wins over the default', async () => {
    const line = (n, time) => `  ✓  ${n} [phone] › e2e/a.spec.ts:${n}:1 › t${n} (${time})`;
    const text = [line(1, '30.0s'), line(2, '31.5s'), line(3, '1.5m')].join('\n');
    assert.match(await report(text), /SLOW 2 over 30 s \(each needs a stated reason\):\n {2}90\.0 s e2e\/a\.spec\.ts › t3\n {2}31\.5 s e2e\/a\.spec\.ts › t2$/);
    assert.match(await report(text, { slowSeconds: 100 }), /SLOW 0 over 100 s:$/);
    assert.match(await report(fs.readFileSync(FLUTTER, 'utf8'), { slowSeconds: 1 }), /SLOW 1 over 1 s .*\n {2}1\.8 s test\/save_test\.dart › orders saves "a draft"$/);
  });

  test('coloured output is read', async () => {
    assert.match(await report('  \x1b[32m✓\x1b[39m  1 a.spec.ts:1:1 › t\x1b[2m (2.0s)\x1b[22m'), /^UI TIME 2\.0 s in 1 /);
  });

  test('any other or malformed output is one "not read" line, never a throw', async () => {
    const odd = ['', 'ok\n', '{"type":"testDone"', '{"type":"testDone","testID":1,"time":5}', '{"type":"suite","suite":null}\n{"type":"testStart","test":7}\n{"type":"testDone","testID":7}', 'null\n[]\n{}',
      '{"type":"suite","suite":{"id":0,"path":"a"}}\n{"type":"testStart","test":{"id":1,"suiteID":0},"time":"x"}\n{"type":"testDone","testID":1,"time":5}'];
    for (const text of odd) assert.match(await report(text), /^UI TIME not read: .*$/, text);
  });

  test('beside a "Failed files:" line the report is one line, so that line stays in the tail a gate reads', async () => {
    const out = await report(`${fs.readFileSync(PLAYWRIGHT, 'utf8')}Failed files: ui e2e/sub/b.spec.js\n`);
    assert.strictEqual(out.includes('\n'), false);
    assert.match(out, /^UI TIME 2\.4 s .* \| SLOW 0 over 30 s:$/);
  });
});

describe('run-selected-specs: why lines and times', () => {
  const LOGIN = 'integration_test/login_test.dart';
  const PAY = 'integration_test/pay_test.dart';
  const SPECS = { file_pattern: '^integration_test/.*_test\\.dart$', map: [{ match: '^lib/', files: [LOGIN] }] };
  const RAN = ['node', '-e', 'console.log("RAN")'];
  const SCOPE = 'scope: integration_test/*_test.dart # D-1\n';

  function repo(uiTests) {
    const dir = mkTmp();
    const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
    const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
    git('init', '-q');
    write('.planning/config.json', JSON.stringify({ stack: { affected: { specs: SPECS }, ...(uiTests === undefined ? {} : { ui_tests: uiTests }) } }));
    write('.planning/DECISIONS.md', render([{ id: 'D-1', kind: 'decision', source: 'owner-chat', status: 'active', answer: '.git/rec.txt', phases: ['1'], question: 'q' }]));
    for (const f of [LOGIN, PAY, 'lib/pay.dart']) write(f, 'x');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    write('lib/pay.dart', 'y');
    return { dir, write };
  }
  const run = ({ dir, write }, extra, ...command) => {
    write('.git/rec.txt', `base: HEAD\nreview: ok\n${extra}`);
    return spawnSync('node', [path.join(SCRIPTS, 'run-selected-specs.mjs'), '.git/rec.txt', '--', ...command], { cwd: dir, encoding: 'utf8' });
  };

  test('with require_why a scope spec without a reason stops the run and each is named', () => {
    const r = run(repo({ require_why: true }), SCOPE, ...RAN);
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /no "why:" line: integration_test\/login_test\.dart, integration_test\/pay_test\.dart/);
    assert.doesNotMatch(r.stdout, /RAN/);
  });

  test('with require_why an unknown reason stops the run; true reasons start it', () => {
    const at = repo({ require_why: true });
    const bad = run(at, `${SCOPE}why: ${LOGIN} ${PAY} # regression\n`, ...RAN);
    assert.strictEqual(bad.status, 2);
    assert.match(bad.stderr, /# regression" is not/);
    assert.doesNotMatch(bad.stdout, /RAN/);
    const good = run(at, `${SCOPE}why: ${LOGIN} ${PAY} # opens lib/pay.dart\n`, ...RAN);
    assert.strictEqual(good.status, 0, good.stderr);
    assert.match(good.stdout, /^RAN$/m);
    assert.doesNotMatch(good.stdout, /WARNING/);
  });

  test('a spec the review added has its reason on the add line', () => {
    const at = repo({ require_why: true });
    at.write('.git/rec.txt', `base: HEAD\nreview: add\nadd: ${PAY} # shares the form\nscope: ${LOGIN} # D-1\nwhy: ${LOGIN} # opens lib/pay.dart\n`);
    const r = spawnSync('node', [path.join(SCRIPTS, 'run-selected-specs.mjs'), '.git/rec.txt', '--', ...RAN], { cwd: at.dir, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
  });

  test('without the key an old record still runs, with a warning', () => {
    const r = run(repo(), `${SCOPE}why: the owner asked for these\n`, ...RAN);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /^WARNING 2 spec\(s\) of the scope line have no "why:" line/m);
    assert.match(r.stdout, /^RAN$/m);
  });

  test('a record without a scope needs no why line, also with require_why', () => {
    const r = run(repo({ require_why: true }), '', ...RAN);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /^RAN$/m);
  });

  test('a malformed stack.ui_tests stops the run', () => {
    const r = run(repo({ require_why: 'yes' }), '', ...RAN);
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /stack\.ui_tests must be/);
  });

  test('the time is printed after the output and the exit code stays the command\'s, read or not', () => {
    const at = repo({ slow_test_seconds: 1 });
    const cat = (file, code) => ['node', '-e', `process.stdout.write(require("fs").readFileSync(${JSON.stringify(file)}));process.exitCode=${code}`];
    const red = run(at, '', ...cat(PLAYWRIGHT, 3));
    assert.strictEqual(red.status, 3);
    assert.match(red.stdout, /4 passed \(3\.1s\)\nUI TIME 2\.4 s[\s\S]*SLOW 2 over 1 s/);
    const green = run(at, '', ...cat(FLUTTER, 0));
    assert.strictEqual(green.status, 0);
    assert.match(green.stdout, /SLOW 1 over 1 s/);
    const unread = run(at, '', 'node', '-e', 'process.stdout.write("no newline");process.exitCode=7');
    assert.strictEqual(unread.status, 7);
    assert.match(unread.stdout, /no newline\nUI TIME not read: [^\n]*\n$/);
  });

  test('a missing command exits 2, a killed one 1', () => {
    const at = repo();
    assert.strictEqual(run(at, '', 'no-such-command-xyz').status, 2);
    assert.strictEqual(run(at, '', 'node', '-e', 'process.kill(process.pid,"SIGKILL");setTimeout(()=>{},5000)').status, 1);
  });

  test('a reader that closes the output early does not change the exit code', async () => {
    const at = repo();
    at.write('.git/rec.txt', 'base: HEAD\nreview: ok\n');
    const late = 'setTimeout(()=>{console.log("a");setTimeout(()=>{console.log("b")},300)},300);process.exitCode=5';
    const child = spawn('node', [path.join(SCRIPTS, 'run-selected-specs.mjs'), '.git/rec.txt', '--', 'node', '-e', late], { cwd: at.dir, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.once('data', () => child.stdout.destroy());
    assert.strictEqual(await new Promise((resolve) => { child.on('exit', resolve); }), 5);
  });

  test('a process the command leaves behind does not hold the run open', () => {
    const at = repo();
    at.write('.git/rec.txt', 'base: HEAD\nreview: ok\n');
    const left = 'require("child_process").spawn(process.execPath,["-e","setTimeout(()=>{},20000)"],{detached:true,stdio:["ignore","inherit","ignore"]}).unref();console.log("RAN")';
    const log = path.join(at.dir, '.git', 'log');
    const fd = fs.openSync(log, 'w');
    const start = Date.now();
    const r = spawnSync('node', [path.join(SCRIPTS, 'run-selected-specs.mjs'), '.git/rec.txt', '--', 'node', '-e', left], { cwd: at.dir, stdio: ['ignore', fd, 'ignore'] });
    const took = Date.now() - start;
    fs.closeSync(fd);
    assert.strictEqual(r.status, 0);
    assert.ok(took < 15000, `${took} ms`);
    assert.match(fs.readFileSync(log, 'utf8'), /RAN\nUI TIME not read/);
  });
});

describe('who gets the rule and the strict check', () => {
  const dests = (capabilities) => {
    const r = renderPreset(BASE, { project: { slug: 'x', owner_title: 'owner' }, stack: { capabilities } });
    return r.files.map((f) => f.dest);
  };

  test('the rule deploys for a web UI or a native UI; native_ui adds the rule and nothing else', () => {
    assert.ok(dests({ backend: {}, web_ui: {} }).includes(RULE));
    const off = dests({ backend: {}, web_ui: false });
    assert.ok(!off.includes(RULE));
    assert.ok(!dests({ web_ui: false, native_ui: false }).includes(RULE));
    assert.deepStrictEqual(dests({ backend: {}, web_ui: false, native_ui: {} }).filter((d) => !off.includes(d)), [RULE]);
  });

  test('a preset file capability is a name or a non-empty list of names', () => {
    const preset = (capability) => {
      const dir = mkTmp();
      fs.writeFileSync(path.join(dir, 'a.md'), 'A');
      fs.writeFileSync(path.join(dir, 'preset.json'), JSON.stringify({ name: 'p', version: '1', files: [{ src: 'a.md', dest: 'docs/a.md', capability }] }));
      return JSON.stringify(loadPreset(dir)).includes('invalid capability');
    };
    assert.deepStrictEqual(['web_ui', ['web_ui', 'native_ui']].map(preset), [false, false]);
    assert.deepStrictEqual([[], [''], [1], 7].map(preset), [true, true, true, true]);
  });

  test('native_ui is a known capability, an object or false', () => {
    const named = (native) => JSON.stringify(validateProfile({ stack: { capabilities: { native_ui: native } } })).includes('stack.capabilities.native_ui');
    assert.deepStrictEqual([{}, false, 'yes'].map(named), [false, false, true]);
  });

  test('project init turns require_why on for a new project with a UI only and never adds native_ui', () => {
    const init = (stack) => applyToConfig({ project: { slug: 'x' }, stack }, { slug: 'x', port_base: 55000 }).stack;
    assert.deepStrictEqual(init({ capabilities: { web_ui: {} } }).ui_tests, { require_why: true });
    assert.deepStrictEqual(init({ capabilities: { web_ui: false, native_ui: {} } }).ui_tests, { require_why: true });
    assert.deepStrictEqual(init({ capabilities: { web_ui: {} }, ui_tests: { require_why: false } }).ui_tests, { require_why: false });
    assert.strictEqual('ui_tests' in init({ capabilities: { web_ui: false } }), false);
    assert.strictEqual('ui_tests' in init({ capabilities: { web_ui: {} }, isolation: { port_base: 55100 } }), false, 'a registered project keeps its config');
    assert.strictEqual('native_ui' in init({ capabilities: {} }).capabilities, false);
  });

  test('project upgrade never turns the check on; the doctor names the key without blocking', () => {
    const stack = { capabilities: { web_ui: {} }, isolation: { port_base: 55100 } };
    assert.strictEqual('ui_tests' in migrateConfig({ stack }).stack, false);
    const found = (s) => doctorFindings(s).filter((f) => f.key === 'stack.ui_tests.require_why');
    assert.deepStrictEqual(found(stack).map((f) => [f.kind, isBlocking(f)]), [['MISSING', false]]);
    assert.strictEqual(found({ capabilities: { native_ui: {} } }).length, 1);
    assert.deepStrictEqual(found({ capabilities: { web_ui: false } }), []);
    assert.deepStrictEqual(found({ ...stack, ui_tests: { require_why: true } }), []);
  });
});
