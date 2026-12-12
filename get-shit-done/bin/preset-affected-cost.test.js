'use strict';

// N+4: the cost rule (stack.affected.tests.cost) and the integration kind's whole suite, through the real affected-tests.mjs.

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const { repo, write, select, selected, cleanup } = require('./preset-affected-fixture.js');

const FILES = {
  'src/a.ts': 'export {};',
  'src/b.ts': 'export {};',
  'src/odd.bin': 'x',
  'tests/fast/f1.test.ts': 'x',
  'tests/fast/f2.test.ts': 'x',
  'tests/slow/s1.test.ts': 'x',
  'tests/slow/s2.test.ts': 'x',
  'tests/other/o.test.ts': 'x',
};
const BASE = {
  file_pattern: '^tests/.*\\.test\\.ts$',
  map: [
    { match: '^src/a\\.ts$', files: ['tests/fast/f1.test.ts', 'tests/fast/f2.test.ts'] },
    { match: '^src/b\\.ts$', files: ['tests/slow/s1.test.ts', 'tests/slow/s2.test.ts'] },
  ],
  groups: { fast: ['tests/fast/**'], slow: ['tests/slow/**'], other: ['tests/other/**'] },
  cost: { full_run_seconds: 100, default_file_seconds: 10, files: { 'tests/slow/**': 50 }, groups: { slow: 6 } },
};
const ALL = ['tests/fast/f1.test.ts', 'tests/fast/f2.test.ts', 'tests/other/o.test.ts', 'tests/slow/s1.test.ts', 'tests/slow/s2.test.ts'];

describe('cost rule', () => {
  afterEach(cleanup);

  test('a selection under the full-run seconds stays a file selection', () => {
    const dir = repo(BASE, FILES);
    write(dir, 'src/a.ts', 'export const a = 1;');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([r.full, r.files, r.cost, r.wholeSuite], [false, ['tests/fast/f1.test.ts', 'tests/fast/f2.test.ts'], undefined, undefined]);
  });

  test('a selection estimated at or above the full run degrades to every candidate and every group, never a partial one', () => {
    const dir = repo(BASE, FILES);
    write(dir, 'src/b.ts', 'export const b = 1;');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([r.full, r.files, r.groups.needed, r.cost, r.wholeSuite], [true, ALL, ['fast', 'slow', 'other'], { estimated: 106, limit: 100 }, true]);
  });

  test('without the cost key the same diff stays partial, and the whole suite is never refused by the file budget', () => {
    const { cost: _c, ...off } = BASE;
    const dir = repo(off, FILES);
    write(dir, 'src/b.ts', 'export const b = 1;');
    assert.deepStrictEqual(selected(dir).files, ['tests/slow/s1.test.ts', 'tests/slow/s2.test.ts']);
    const tight = repo({ ...BASE, cost: { ...BASE.cost, full_run_seconds: 50 }, budget: { max_files: 1 } }, FILES);
    write(tight, 'src/b.ts', 'export const b = 1;');
    write(tight, '.git/rec.txt', 'base: HEAD\nreview: ok\n');
    const r = select(tight, '.git/rec.txt');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(JSON.parse(r.stdout).files.length, 5);
  });

  test('an unmapped path under the integration kind widens to the whole suite with the path as the reason; a unit kind selects only its files', () => {
    const integration = repo({ ...BASE, kind: 'integration', cost: undefined }, FILES);
    write(integration, 'src/odd.bin', 'changed');
    const r = selected(integration);
    assert.deepStrictEqual([r.full, r.files, r.groups.needed], [true, ALL, ['fast', 'slow', 'other']]);
    assert.match(r.reason, /unmapped path src\/odd\.bin/);
    assert.deepStrictEqual(r.widenedBy, ['src/odd.bin']);
    const unit = repo({ ...BASE, cost: undefined }, FILES);
    write(unit, 'src/odd.bin', 'changed');
    assert.deepStrictEqual(selected(unit).files, []);
  });

  test('a malformed cost (no default seconds, a group that does not exist, a negative number) is an error value', () => {
    for (const cost of [{ full_run_seconds: 100 }, { full_run_seconds: 100, default_file_seconds: 1, groups: { nope: 1 } }, { full_run_seconds: 100, default_file_seconds: -1 }, { full_run_seconds: 0, default_file_seconds: 1 }]) {
      assert.strictEqual(select(repo({ ...BASE, cost }, FILES)).status, 2, JSON.stringify(cost));
    }
  });
  test('an estimate equal to the full run is the whole suite; one second under stays partial', () => {
    const at = repo({ ...BASE, cost: { ...BASE.cost, full_run_seconds: 20 } }, FILES);
    write(at, 'src/a.ts', 'export const a = 1;');
    const r = selected(at);
    assert.deepStrictEqual([r.full, r.wholeSuite, r.cost], [true, true, { estimated: 20, limit: 20 }]);
    const under = repo({ ...BASE, cost: { ...BASE.cost, full_run_seconds: 21 } }, FILES);
    write(under, 'src/a.ts', 'export const a = 1;');
    assert.deepStrictEqual([selected(under).full, selected(under).files], [false, ['tests/fast/f1.test.ts', 'tests/fast/f2.test.ts']]);
  });
});
