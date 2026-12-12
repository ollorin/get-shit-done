'use strict';

// N+4: a deleted, renamed or unreadable test or helper file widens the selection (its bucket or group, else the whole suite)
// and is never in the run list, through the real affected-tests.mjs.

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { repo, selected, cleanup } = require('./preset-affected-fixture.js');

const FILES = {
  'tests/wallet/a.test.ts': 'import { h } from "./helpers/h.ts";',
  'tests/wallet/b.test.ts': 'x',
  'tests/wallet/helpers/h.ts': 'export const h = 1;',
  'tests/games/g.test.ts': 'import { s } from "../helpers/shared.ts";',
  'tests/helpers/shared.ts': 'export const s = 1;',
  'tests/top.test.ts': 'x',
  'src/x.ts': 'export {};',
};
const UNIT = { file_pattern: '^tests/.*\\.test\\.ts$', derive: { sources: '^src/.*\\.ts$', routes: '^pages/([a-z]+)\\.ts$', edge_kinds: { test_support: '^tests/(.*/)?helpers/' } } };
const GROUPS = { ...UNIT, groups: { wallet: ['tests/wallet/**'], rest: ['tests/*.test.ts', 'tests/games/**'] } };
const BUCKETS = { ...UNIT, bucket_files: { wallet: '^tests/wallet/' }, map: [{ match: '^src/', buckets: ['wallet'] }] };

const git = (dir, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
const rm = (dir, rel) => fs.rmSync(path.join(dir, rel));

describe('a missing test or helper file widens, never silently drops', () => {
  afterEach(cleanup);

  test('a test file deleted in the working tree widens to its group: the run lists only files that exist, the reason names the path', () => {
    const dir = repo(GROUPS, FILES);
    rm(dir, 'tests/wallet/b.test.ts');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.files, ['tests/wallet/a.test.ts']);
    assert.match(JSON.stringify(r), /tests\/wallet\/b\.test\.ts/);
    assert.deepStrictEqual(r.groups.needed, ['wallet']);
  });

  test('a renamed test file widens through its old path to the group it left', () => {
    const dir = repo(GROUPS, FILES);
    git(dir, 'mv', 'tests/wallet/b.test.ts', 'tests/games/b2.test.ts');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.files.includes('tests/wallet/a.test.ts'), r.files.join());
    assert.ok(r.files.includes('tests/games/b2.test.ts'));
    assert.ok(!r.files.includes('tests/wallet/b.test.ts'));
    assert.match(r.reason ?? JSON.stringify(r.why), /tests\/wallet\/b\.test\.ts/);
  });

  test('a deleted test_support helper widens to the group of its path', () => {
    const dir = repo(GROUPS, FILES);
    git(dir, 'rm', '-q', 'tests/wallet/helpers/h.ts');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.files, ['tests/wallet/a.test.ts', 'tests/wallet/b.test.ts']);
    assert.match(JSON.stringify(r), /tests\/wallet\/helpers\/h\.ts/);
  });

  test('a deleted file in a bucket widens to the bucket_files bucket', () => {
    const dir = repo(BUCKETS, FILES);
    rm(dir, 'tests/wallet/b.test.ts');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([r.files, r.buckets], [['tests/wallet/a.test.ts'], ['wallet']]);
  });

  test('a deleted test or helper that belongs to no group or bucket widens to the whole suite', () => {
    for (const gone of ['tests/top.test.ts', 'tests/helpers/shared.ts']) {
      const dir = repo(UNIT, FILES);
      git(dir, 'rm', '-q', gone);
      const r = selected(dir);
      assert.strictEqual(r.status, 0, r.stderr);
      assert.strictEqual(r.full, true, gone);
      assert.deepStrictEqual(r.files, Object.keys(FILES).filter((f) => /\.test\.ts$/.test(f) && f !== gone).sort(), gone);
      assert.match(r.reason, new RegExp(gone.replace(/\./g, '\\.')));
    }
  });

  test('an unreadable candidate (a dangling link) is not in the run list and widens, naming the path', () => {
    const dir = repo(UNIT, { ...FILES });
    fs.symlinkSync('nowhere.ts', path.join(dir, 'tests/ghost.test.ts'));
    git(dir, 'add', 'tests/ghost.test.ts');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(!r.files.includes('tests/ghost.test.ts'), r.files.join());
    assert.strictEqual(r.full, true);
    assert.match(r.reason, /tests\/ghost\.test\.ts/);
  });

  test('a deleted ordinary source file keeps its own rule (the map entry), no widening', () => {
    const dir = repo({ ...UNIT, map: [{ match: '^src/x\\.ts$', files: ['tests/top.test.ts'] }] }, FILES);
    rm(dir, 'src/x.ts');
    const r = selected(dir);
    assert.deepStrictEqual([r.full, r.files], [false, ['tests/top.test.ts']]);
  });
});
