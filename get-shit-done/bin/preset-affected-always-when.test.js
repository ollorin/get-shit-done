'use strict';

// N+4: always_run entries with a trigger ({ when, when_group, files }), through the real affected-tests.mjs.

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const { repo, write, select, selected, cleanup } = require('./preset-affected-fixture.js');

const FILES = {
  'functions/a/index.ts': 'export {};',
  'migrations/001.sql': 'select 1;',
  'src/x.ts': 'export {};',
  'docs/readme.md': 'x',
  'tests/matrix-1.test.ts': 'x',
  'tests/matrix-2.test.ts': 'x',
  'tests/catalog.test.ts': 'x',
  'tests/wallet/w.test.ts': 'x',
  'tests/x.test.ts': 'x',
  'tests/always.test.ts': 'x',
};
const BASE = {
  file_pattern: '^tests/.*\\.test\\.ts$',
  ignore: ['^docs/'],
  always_run: ['tests/always.test.ts',
    { when: ['functions/**'], files: ['tests/matrix-*.test.ts'] },
    { when_group: ['wallet'], files: ['tests/catalog.test.ts'] }],
  map: [{ match: '^src/x\\.ts$', files: ['tests/x.test.ts'] }, { match: '^migrations/', files: ['tests/wallet/w.test.ts'] }],
  groups: { wallet: ['tests/wallet/**'], rest: ['tests/*.test.ts'] },
};

describe('conditional always_run', () => {
  afterEach(cleanup);

  test('a changed path under a when glob adds its files, listed as always_run additions; another change adds none', () => {
    const dir = repo({ ...BASE, derive: { sources: '^(src|functions)/.*\\.ts$', routes: '^pages/([a-z]+)\\.ts$' }, map: [...BASE.map, { match: '^functions/', files: ['tests/x.test.ts'] }] }, FILES);
    write(dir, 'functions/a/index.ts', 'export const a = 1;');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.files, ['tests/always.test.ts', 'tests/matrix-1.test.ts', 'tests/matrix-2.test.ts', 'tests/x.test.ts']);
    assert.deepStrictEqual(r.added.map((a) => [a.file, a.added_by]).sort(), [['tests/always.test.ts', 'always_run'], ['tests/matrix-1.test.ts', 'always_run'], ['tests/matrix-2.test.ts', 'always_run']]);
    const other = repo({ ...BASE }, FILES);
    write(other, 'src/x.ts', 'export const x = 1;');
    assert.deepStrictEqual(selected(other).files, ['tests/always.test.ts', 'tests/x.test.ts']);
  });

  test('a selected file of a when_group group adds its files', () => {
    const dir = repo(BASE, FILES);
    write(dir, 'migrations/001.sql', 'select 2;');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.files, ['tests/always.test.ts', 'tests/catalog.test.ts', 'tests/wallet/w.test.ts']);
  });

  test('a when entry without a group config works, and its files are an added set the budget does not count', () => {
    const { groups: _g, always_run: _a, ...plain } = BASE;
    const dir = repo({ ...plain, always_run: [{ when: ['src/**'], files: ['tests/matrix-1.test.ts'] }], budget: { max_files: 1 } }, FILES);
    write(dir, 'src/x.ts', 'export const x = 1;');
    write(dir, '.git/rec.txt', 'base: HEAD\nreview: ok\n');
    const r = select(dir, '.git/rec.txt');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).files, ['tests/matrix-1.test.ts', 'tests/x.test.ts']);
  });

  test('a rule naming a group that does not exist, a trigger-less rule or a files glob matching nothing is an error value', () => {
    const bad = [
      [{ when_group: ['nope'], files: ['tests/catalog.test.ts'] }],
      [{ files: ['tests/catalog.test.ts'] }],
      [{ when: ['src/**'], files: ['tests/none-*.test.ts'] }],
    ];
    for (const always_run of bad) {
      const dir = repo({ ...BASE, always_run }, FILES);
      const r = select(dir);
      assert.strictEqual(r.status, 2, JSON.stringify(always_run));
    }
  });
});
