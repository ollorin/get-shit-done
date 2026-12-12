'use strict';

// The budget, the saved selection record, groups, always_run and smoke on the test selector (scripts/affected-tests.mjs).

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', 'presets', 'base', 'scripts');
const TEST_FILES = [
  'tests/scan.test.ts', 'tests/b1/a1.test.ts', 'tests/b1/a2.test.ts', 'tests/b1/a3.test.ts',
  'tests/b2/x1.test.ts', 'tests/b2/x2.test.ts', 'tests/b2/x3.test.ts', 'tests/wallet/w.test.ts', 'tests/misc/u.test.ts',
];
const SPEC_FILES = ['e2e/a.spec.ts', 'e2e/b.spec.ts'];
const BASE = {
  file_pattern: '^tests/.*\\.test\\.ts$',
  always_run: ['tests/scan.test.ts'],
  ignore: ['^e2e/'],
  fallback: ['^package\\.json$', '^tsconfig\\.json$'],
  map: [
    { match: '^src/a/', files: ['tests/b1/a1.test.ts', 'tests/b1/a2.test.ts', 'tests/b1/a3.test.ts'] },
    { match: '^src/u/', files: ['tests/misc/u.test.ts'] },
  ],
  bucket_files: { B2: '^tests/b2/' },
};
const { bucket_files: _unused, ...NO_BUCKETS } = BASE;
const GROUPS = { B1: ['tests/b1/**'], B2: ['tests/b2/*.test.ts'], wallet: ['tests/wallet/**'] };

describe('affected-tests budget, record, groups and smoke', () => {
  const dirs = [];
  afterEach(() => { while (dirs.length > 0) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });

  const write = (dir, rel, text = 'x') => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  function repo(tests, specs = { file_pattern: '^e2e/.*\\.spec\\.ts$', map: [{ match: '^src/', files: ['e2e/a.spec.ts', 'e2e/b.spec.ts'] }] }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-api-budget-'));
    dirs.push(dir);
    const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    write(dir, '.planning/config.json', JSON.stringify({ stack: { affected: { tests, specs } } }));
    for (const f of [...TEST_FILES, ...SPEC_FILES]) write(dir, f);
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    return dir;
  }
  const node = (dir, script, ...args) => spawnSync('node', [path.join(SCRIPTS, script), ...args], { cwd: dir, encoding: 'utf8' });
  const tests = (dir, ...args) => node(dir, 'affected-tests.mjs', 'HEAD', ...args);
  const record = (dir, text) => write(dir, '.git/rec.txt', text);
  const saved = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.git/rec.txt.tests.selection.json'), 'utf8'));

  test('a selection over the budget is refused without a keep line and allowed with one keep line per file above it', () => {
    const dir = repo({ ...BASE, budget: { max_files: 1 } });
    write(dir, 'src/a/x.ts', 'n');
    record(dir, 'base: HEAD\nreview: ok\n');
    const bare = tests(dir, '.git/rec.txt');
    assert.strictEqual(bare.status, 2, bare.stdout);
    assert.match(bare.stderr, /exceed the budget of 1/);
    assert.strictEqual(saved(dir).budget.outcome, 'refused');
    record(dir, 'base: HEAD\nreview: ok\nkeep: tests/b1/a1.test.ts # src/a/x.ts: the a1 flow\nkeep: tests/b1/a2.test.ts # src/a/x.ts: the a2 flow\nkeep: tests/b1/a3.test.ts # src/a/x.ts: the a3 flow\n');
    const kept = tests(dir, '.git/rec.txt');
    assert.strictEqual(kept.status, 0, kept.stderr);
    assert.strictEqual(saved(dir).budget.outcome, 'kept over budget');
  });

  test('a selection widened by two harness paths needs one keep line per widening path', () => {
    const dir = repo({ ...BASE, budget: { max_files: 1 } });
    write(dir, 'package.json', 'n');
    write(dir, 'tsconfig.json', 'n');
    record(dir, 'base: HEAD\nreview: ok\nkeep: tests/b2/x1.test.ts # package.json: deps\n');
    const one = tests(dir, '.git/rec.txt');
    assert.strictEqual(one.status, 2);
    assert.match(one.stderr, /tsconfig\.json/);
    record(dir, 'base: HEAD\nreview: ok\nkeep: tests/b2/x1.test.ts # package.json: deps\nkeep: tests/b2/x2.test.ts # tsconfig.json: compiler\n');
    const both = tests(dir, '.git/rec.txt');
    assert.strictEqual(both.status, 0, both.stderr);
    assert.strictEqual(saved(dir).selection.files.filter((f) => f.startsWith('tests/b2/')).length, 3);
  });

  test('the saved record carries the sha256 of the config, the head and the same keys as the UI record', () => {
    const dir = repo({ ...BASE, budget: { max_files: 10, max_percent: 100 } });
    write(dir, 'src/a/x.ts', 'n');
    write(dir, 'e2e/a.spec.ts', 'changed');
    record(dir, 'base: HEAD\nreview: ok\n');
    assert.strictEqual(tests(dir, '.git/rec.txt').status, 0);
    const ui = node(dir, 'run-selected-specs.mjs', '.git/rec.txt', '--', 'node', '-e', '0');
    assert.strictEqual(ui.status, 0, ui.stderr);
    const uiRecord = JSON.parse(fs.readFileSync(path.join(dir, '.git/rec.txt.selection.json'), 'utf8'));
    const api = saved(dir);
    assert.deepStrictEqual(Object.keys(api).sort(), Object.keys(uiRecord).sort());
    assert.match(api.config, /^[0-9a-f]{64}$/);
    assert.match(api.head, /^[0-9a-f]{40}$/);
    assert.deepStrictEqual(api.selection.files, ['tests/b1/a1.test.ts', 'tests/b1/a2.test.ts', 'tests/b1/a3.test.ts', 'tests/scan.test.ts']);
  });

  test('groups: the record lists the needed groups, a file in no group under ungrouped, and a full selection needs every group', () => {
    const dir = repo({ ...NO_BUCKETS, groups: GROUPS });
    write(dir, 'src/a/x.ts', 'n');
    write(dir, 'src/u/y.ts', 'n');
    record(dir, 'base: HEAD\nreview: ok\n');
    const r = tests(dir, '.git/rec.txt');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).groups, { needed: ['B1'], ungrouped: ['tests/misc/u.test.ts', 'tests/scan.test.ts'] });
    assert.deepStrictEqual(saved(dir).groups, { needed: ['B1'], ungrouped: ['tests/misc/u.test.ts', 'tests/scan.test.ts'] });
    write(dir, 'src/zzz.ts', 'n');
    const full = JSON.parse(tests(dir, '.git/rec.txt').stdout);
    assert.strictEqual(full.full, true);
    assert.deepStrictEqual(full.groups.needed, ['B1', 'B2', 'wallet']);
    assert.ok(full.groups.ungrouped.includes('tests/misc/u.test.ts'), 'a selected file in no group is never dropped');
  });

  test('without a groups key the output is the plain selection and no record is written without a record argument', () => {
    const dir = repo(BASE);
    write(dir, 'src/u/y.ts', 'n');
    const r = tests(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, '{"full":false,"files":["tests/misc/u.test.ts","tests/scan.test.ts"],"buckets":[],"reason":"changed paths mapped","why":[]}\n');
  });

  test('always_run and smoke files are added when the selection is not full, are counted apart from the budget, and are listed with added_by', () => {
    const dir = repo({ ...NO_BUCKETS, groups: GROUPS, smoke: ['wallet'], budget: { max_files: 1 } });
    write(dir, 'src/u/y.ts', 'n');
    record(dir, 'base: HEAD\nreview: ok\n');
    const r = tests(dir, '.git/rec.txt');
    assert.strictEqual(r.status, 0, r.stderr);
    const record1 = saved(dir);
    assert.deepStrictEqual(record1.added, [{ file: 'tests/scan.test.ts', added_by: 'always_run' }, { file: 'tests/wallet/w.test.ts', added_by: 'smoke' }]);
    assert.deepStrictEqual(record1.selection.files, ['tests/misc/u.test.ts', 'tests/scan.test.ts', 'tests/wallet/w.test.ts']);
    assert.strictEqual(record1.budget.run, 1);
    assert.deepStrictEqual(record1.groups.needed, ['wallet']);
    write(dir, 'src/zzz.ts', 'n');
    record(dir, 'base: HEAD\nreview: ok\nkeep: tests/misc/u.test.ts # src/u/y.ts: u flow\n');
    const full = JSON.parse(tests(dir, '.git/rec.txt').stdout);
    assert.strictEqual(full.full, true);
    assert.deepStrictEqual(full.added, [{ file: 'tests/scan.test.ts', added_by: 'always_run' }]);
  });

  test('an empty selection with groups configured still exits 0', () => {
    const dir = repo({ ...NO_BUCKETS, groups: GROUPS, smoke: ['wallet'], budget: { max_files: 1 } });
    record(dir, 'base: HEAD\nreview: ok\n');
    const r = tests(dir, '.git/rec.txt');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).files, ['tests/scan.test.ts']);
  });

  test('an add: line of the record is printed with the selection, the same files the budget counts', () => {
    const dir = repo({ ...NO_BUCKETS, groups: GROUPS, budget: { max_files: 10, max_percent: 100 } });
    write(dir, 'src/u/y.ts', 'n');
    record(dir, 'base: HEAD\nreview: add\nadd: tests/wallet/w.test.ts # the wallet flow\n');
    const r = tests(dir, '.git/rec.txt');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).files, saved(dir).run);
    assert.ok(JSON.parse(r.stdout).files.includes('tests/wallet/w.test.ts'), r.stdout);
  });

  test('a record kept in the working tree, and the saved record beside it, are never changed paths of the diff', () => {
    const dir = repo({ ...NO_BUCKETS, groups: GROUPS });
    write(dir, 'src/u/y.ts', 'n');
    write(dir, 'cap/rec.txt', 'base: HEAD\nreview: ok\n');
    const first = tests(dir, 'cap/rec.txt');
    const again = tests(dir, 'cap/rec.txt');
    for (const r of [first, again]) {
      assert.strictEqual(r.status, 0, r.stderr);
      assert.deepStrictEqual([JSON.parse(r.stdout).full, JSON.parse(r.stdout).files], [false, ['tests/misc/u.test.ts', 'tests/scan.test.ts']]);
    }
    const ui = node(dir, 'run-selected-specs.mjs', 'cap/rec.txt', '--', 'node', '-e', '0');
    assert.strictEqual(ui.status, 0, ui.stderr);
    assert.deepStrictEqual(JSON.parse(tests(dir, 'cap/rec.txt').stdout).full, false);
  });

  test('a refused or failed run leaves no saved record of an earlier run, and a symlink at its place is replaced, never followed', () => {
    const dir = repo({ ...NO_BUCKETS, groups: GROUPS, smoke: ['wallet'] });
    write(dir, 'src/u/y.ts', 'n');
    record(dir, 'base: HEAD\nreview: ok\n');
    assert.strictEqual(tests(dir, '.git/rec.txt').status, 0);
    const savedFile = path.join(dir, '.git/rec.txt.tests.selection.json');
    assert.ok(fs.existsSync(savedFile));
    record(dir, 'base: HEAD\n');
    assert.strictEqual(tests(dir, '.git/rec.txt').status, 2);
    assert.strictEqual(fs.existsSync(savedFile), false, 'the stale record is gone');
    const victim = path.join(dir, '.git/victim.txt');
    fs.writeFileSync(victim, 'keep');
    fs.symlinkSync(victim, savedFile);
    record(dir, 'base: HEAD\nreview: ok\n');
    assert.strictEqual(tests(dir, '.git/rec.txt').status, 0);
    assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'keep');
    assert.strictEqual(fs.lstatSync(savedFile).isSymbolicLink(), false);
    assert.strictEqual(saved(dir).budget.added, 2);
  });
});
