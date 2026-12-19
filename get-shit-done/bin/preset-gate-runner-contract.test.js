'use strict';

// The base pre-PR gate's runner contract, through the real scripts/pre-pr-gate.sh on a fixture: a "Rerun:" line is never executed and a
// "Failed files:" line never shrinks a rerun below what the log parser reads as failed.

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', 'presets', 'base', 'scripts');
const GIT = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false'];
const tmps = [];
afterEach(() => { while (tmps.length > 0) fs.rmSync(tmps.pop(), { recursive: true, force: true }); });

const git = (cwd, ...args) => {
  const r = spawnSync('git', [...GIT, ...args], { cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

// run.sh logs its arguments to calls.txt, prints log.txt on a whole run and exits 1 when any file it runs is listed in fail.txt.
const RUN_SH = [
  'echo "run $*" >> calls.txt',
  'if [ $# -eq 0 ]; then cat log.txt; exit 1; fi',
  'RC=0',
  'for f in "$@"; do grep -qxF "$f" fail.txt && RC=1; done',
  'exit $RC',
  '',
].join('\n');

const fixture = (log, failing, extra = () => {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-runner-contract-'));
  tmps.push(root);
  git(root, 'init', '-q', '-b', 'main');
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  for (const f of ['pre-pr-gate.sh', 'lib/failed-files.mjs', 'lib/gate-ledger.sh']) put(`scripts/${f}`, fs.readFileSync(path.join(SCRIPTS, f), 'utf8'));
  const commands = { typecheck: 'true', lint: 'true', test_all: 'sh run.sh', test_file: 'sh run.sh {file}' };
  put('.planning/config.json', JSON.stringify({ stack: { commands, gates: [] } }));
  put('run.sh', RUN_SH);
  put('log.txt', log);
  put('fail.txt', failing.join('\n') + '\n');
  put('tests/a.test.ts', '');
  put('tests/b.test.ts', '');
  put('.gitignore', '.tmp/\ncalls.txt\nlog.txt\nfail.txt\n');
  extra(root);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'fixture');
  const gate = () => {
    fs.writeFileSync(path.join(root, 'calls.txt'), '');
    const r = spawnSync('sh', ['scripts/pre-pr-gate.sh'], { cwd: root, encoding: 'utf8', timeout: 60000 });
    const calls = fs.readFileSync(path.join(root, 'calls.txt'), 'utf8').trim().split('\n');
    return { rc: r.status, out: r.stdout + r.stderr, calls };
  };
  const markerPath = path.join(git(root, 'rev-parse', '--absolute-git-dir').trim(), '.pre-pr-passed');
  return { gate, root, marked: () => fs.existsSync(markerPath) };
};

const A = ' FAIL  tests/a.test.ts > x';
const B = ' FAIL  tests/b.test.ts > y';
const one = [A, ' Test Files  1 failed | 1 passed (2)'];
const two = [A, B, ' Test Files  2 failed | 0 passed (2)'];
const logOf = (...lines) => lines.join('\n') + '\n';

describe('pre-PR gate runner contract', () => {
  test('E1/E2 a Rerun line is printed but never executed: the failed file reruns and no marker is written while it still fails', () => {
    for (const rerun of ['sh run.sh tests/b.test.ts', 'sh run.sh --filter=zzz', 'sh run.sh -u tests/b.test.ts']) {
      const { gate, marked } = fixture(logOf(...one, 'Failed files: unit tests/a.test.ts', `Rerun: ${rerun}`), ['tests/a.test.ts']);
      const first = gate();
      assert.strictEqual(first.rc, 1, first.out);
      assert.deepStrictEqual(first.calls, ['run'], rerun);
      assert.ok(first.out.includes(`informational, never executed): ${rerun}\n`), first.out);
      const second = gate();
      assert.deepStrictEqual(second.calls, ['run tests/a.test.ts'], rerun);
      assert.strictEqual(second.rc, 1, second.out);
      assert.strictEqual(marked(), false, rerun);
    }
  });

  test('E1 control: once the failed file is fixed the same resume goes green and writes the marker', () => {
    const { gate, marked } = fixture(logOf(...one, 'Failed files: unit tests/a.test.ts', 'Rerun: sh run.sh tests/b.test.ts'), []);
    gate();
    assert.deepStrictEqual(gate().calls, ['run tests/a.test.ts']);
    assert.strictEqual(marked(), true);
  });

  test('E3 a Failed files line that drops a file the parser reads as failed is refused: both files rerun, no marker while the dropped one fails', () => {
    const { gate, marked } = fixture(logOf(...two, 'Failed files: unit tests/a.test.ts'), ['tests/b.test.ts']);
    const first = gate();
    assert.match(first.out, /leaves out a file the parser reads as failed/);
    const second = gate();
    assert.deepStrictEqual(second.calls, ['run tests/a.test.ts tests/b.test.ts']);
    assert.strictEqual(second.rc, 1, second.out);
    assert.strictEqual(marked(), false);
  });

  test('a Failed files line that adds a file to the parser set is used as it is', () => {
    const { gate } = fixture(logOf(...one, 'Failed files: unit tests/a.test.ts tests/b.test.ts'), []);
    gate();
    assert.deepStrictEqual(gate().calls, ['run tests/a.test.ts tests/b.test.ts']);
  });

  test('hostile Failed files lines never change what reruns: flag-like paths, a missing file and an empty list fall back to the parser set, a duplicate runs once', () => {
    for (const line of ['--filter=x', '-u', 'tests/a.test.ts --filter=x', 'tests/a.test.ts -u', 'tests/ghost.test.ts', '']) {
      const { gate } = fixture(logOf(...one, `Failed files: unit ${line}`.trimEnd()), ['tests/a.test.ts']);
      gate();
      assert.deepStrictEqual(gate().calls, ['run tests/a.test.ts'], JSON.stringify(line));
    }
    const dup = fixture(logOf(...one, 'Failed files: unit tests/a.test.ts tests/a.test.ts'), ['tests/a.test.ts']);
    dup.gate();
    assert.deepStrictEqual(dup.gate().calls, ['run tests/a.test.ts']);
  });

  test('a Failed files group that starts with a dash is refused: the line adds nothing', () => {
    const { gate } = fixture(logOf(...one, 'Failed files: -g tests/a.test.ts tests/b.test.ts'), ['tests/a.test.ts']);
    gate();
    assert.deepStrictEqual(gate().calls, ['run tests/a.test.ts']);
  });

  test('with no parser reading the log a Failed files line is advisory: the whole check reruns', () => {
    const { gate, marked } = fixture(logOf('boom', 'Failed files: unit tests/a.test.ts', 'Rerun: sh run.sh tests/a.test.ts'), ['tests/b.test.ts']);
    const first = gate();
    assert.match(first.out, /advisory only/);
    const second = gate();
    assert.deepStrictEqual(second.calls, ['run']);
    assert.strictEqual(marked(), false);
  });

  test('a Rerun line is never executed, even on a certain log: a hint that would create a file creates none', () => {
    const { gate, root } = fixture(logOf(...one, 'Failed files: unit tests/a.test.ts', 'Rerun: touch pwned.txt'), ['tests/a.test.ts']);
    const first = gate();
    assert.ok(first.out.includes('informational, never executed): touch pwned.txt\n'), first.out);
    gate();
    assert.strictEqual(fs.existsSync(path.join(root, 'pwned.txt')), false);
  });

  test('E10 a zero-failed summary on a nonzero exit is not a certain empty set: the whole check reruns, with or without a Failed files line', () => {
    for (const declared of [['Failed files: unit tests/a.test.ts'], []]) {
      const { gate } = fixture(logOf(' Test Files  0 failed | 2 passed (2)', ...declared), ['tests/a.test.ts']);
      gate();
      const second = gate();
      assert.deepStrictEqual(second.calls, ['run'], declared.join());
      assert.doesNotMatch(second.out, /malformed/);
    }
  });

  test('a failed test file that is a symlink out of the tree is not certain: the whole check reruns', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-runner-outside-'));
    tmps.push(outside);
    fs.writeFileSync(path.join(outside, 'x.test.ts'), '');
    const link = (root) => fs.symlinkSync(path.join(outside, 'x.test.ts'), path.join(root, 'tests', 'link.test.ts'));
    const { gate } = fixture(logOf(' FAIL  tests/link.test.ts > x', ' Test Files  1 failed | 1 passed (2)'), ['tests/link.test.ts'], link);
    gate();
    assert.deepStrictEqual(gate().calls, ['run']);
  });
});
