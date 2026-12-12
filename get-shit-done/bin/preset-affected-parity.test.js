'use strict';

// N+4 parity: a config without any of the new keys (kind, cost, conditional always_run, endpoint, path, sql edge kinds)
// prints byte for byte what the selector printed before them: the pinned file was produced by the selector of commit d9afef61.

const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert');
const { repo, write, select, cleanup } = require('./preset-affected-fixture.js');

const FILES = {
  'src/hub.ts': 'export const h = 1;',
  'src/mid.ts': 'import { h } from "./hub.ts";',
  'src/leaf.ts': 'export const l = 1;',
  'src/handler.ts': 'export const q = (db) => db.rpc("wallet.apply");',
  'migrations/001.sql': 'create table wallet.t (id int);',
  'tests/helpers/h.ts': 'export {};',
  'tests/b1/a.test.ts': 'import { h } from "../../src/hub.ts";',
  'tests/b1/b.test.ts': 'import "../../src/mid.ts";\nimport "../helpers/h.ts";',
  'tests/b2/c.test.ts': 'import "../../src/leaf.ts";\nimport "../../src/handler.ts";',
  'tests/b2/d.test.ts': 'export {};',
  'tests/smoke.test.ts': 'export {};',
  'docs/x.md': 'x',
};
const CONFIG = {
  file_pattern: '^tests/.*\\.test\\.ts$',
  always_run: ['tests/smoke.test.ts'],
  ignore: ['^docs/'],
  fallback: ['^package\\.json$'],
  map: [{ match: '^src/leaf\\.ts$', files: ['tests/b2/d.test.ts'], buckets: ['B2'] }],
  bucket_files: { B1: '^tests/b1/', B2: '^tests/b2/' },
  groups: { B1: ['tests/b1/**'], B2: ['tests/b2/**'] },
  smoke: ['B2'],
  tiers: { smoke: ['tests/smoke.test.ts'] },
  budget: { max_files: 10, max_percent: 100 },
  derive: {
    sources: '^(src|tests)/.*\\.ts$',
    routes: '^pages/([a-z]+)\\.ts$',
    edge_kinds: { test_support: '^tests/helpers/' },
    max_depth: 2,
    hubs: [{ match: '^src/hub\\.ts$', smoke: 'smoke' }],
    migrations: { match: '^migrations/.*\\.sql$', objects: [{ match: '^wallet\\.', buckets: ['B2'] }] },
  },
};
const CHANGES = {
  hub: ['src/hub.ts', 'x'],
  leaf: ['src/leaf.ts', 'x'],
  helper: ['tests/helpers/h.ts', 'x'],
  migration: ['migrations/002.sql', 'alter table wallet.t add column a int;'],
  wide: ['migrations/002.sql', 'create extension foo;'],
  harness: ['package.json', '{}'],
  unmapped: ['src/new.bin', 'x'],
  docs: ['docs/x.md', 'y'],
  none: null,
};
const EXPECTED_FILE = path.join(__dirname, 'preset-affected-parity.expected.json');

test('without the new keys the selector prints what it printed before', () => {
  const out = Object.fromEntries(Object.entries(CHANGES).map(([name, change]) => {
    const dir = repo(CONFIG, FILES);
    if (change) write(dir, change[0], change[1]);
    const r = select(dir);
    cleanup();
    return [name, `${r.status} ${r.stdout}${r.stderr}`];
  }));
  // N4_PRINT=1 with N4_SCRIPTS at the base commit regenerates the pinned file.
  if (process.env.N4_PRINT) fs.writeFileSync(EXPECTED_FILE, `${JSON.stringify(out, null, 2)}\n`);
  else assert.deepStrictEqual(out, JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8')));
});
