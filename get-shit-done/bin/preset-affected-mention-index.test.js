'use strict';

// Review 10 H2: the mention scan indexes each file once per run. The indexed result equals the per-name rescan (kept here as the
// reference), and a 1200-name closure over 100 sources finishes inside a wall limit through the real affected-tests.mjs.

const path = require('path');
const { spawnSync } = require('child_process');
const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const { repo, write, SCRIPTS, cleanup } = require('./preset-affected-fixture.js');

const NAMES = 1200;
const SOURCES = 100;
const LIMIT_MS = 20000;

const reference = ({ texts, name, self, skip, isCandidate, isMigration }, stringText) => {
  const word = name.slice(name.lastIndexOf('.') + 1);
  const re = new RegExp(`(?<!\\w)${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i');
  return [...texts].filter(([f, t]) => f !== self && !skip(f) && !isMigration(f) && re.test(isCandidate(f) ? t : stringText(t))).map(([f]) => f);
};

describe('mention scan index (H2)', () => {
  afterEach(cleanup);

  test('the indexed scan equals the per-name rescan for plain, mixed-case, quoted and non-word names', async () => {
    const { mentionsOf, stringText } = await import(path.join(SCRIPTS, 'lib', 'sql-edge.mjs'));
    const texts = new Map([
      ['src/a.ts', 'export const q = "Wallet_Ledger"; // other_name'],
      ['src/b.ts', 'type T = { "wallet_ledger": 1 };\nconst x = `a ${"b"} wallet_ledger_extra`;'],
      ['tests/c.test.ts', 'await rpc(wallet_ledger); // other_name'],
      ['migrations/001.sql', 'create table wallet_ledger();'],
      ['src/d.ts', 'const s = "x.y-z"; const t = \'ÉCOLE\';'],
    ]);
    const args = (name) => ({ texts, name, self: 'migrations/002.sql', skip: (f) => f === 'src/skip.ts', isCandidate: (f) => f.startsWith('tests/'), isMigration: (f) => f.endsWith('.sql') });
    for (const name of ['public.wallet_ledger', 'WALLET_LEDGER', 'other_name', 'wallet_ledger_extra', 'x.y-z', '"wallet_ledger"', 'école', 'missing']) {
      assert.deepStrictEqual(mentionsOf(args(name)), reference(args(name), stringText), name);
    }
  });

  test(`a ${NAMES}-name closure over ${SOURCES} sources selects inside ${LIMIT_MS} ms`, () => {
    const cfg = { kind: 'integration', file_pattern: '^tests/.*\\.test\\.ts$', derive: { sources: '^(src|tests)/.*\\.ts$', routes: '^pages/([a-z]+)/index\\.ts$', edge_kinds: { sql: true }, migrations: { match: '^migrations/.*\\.sql$' } } };
    const fn = (n, b) => `create or replace function public.${n}() returns int language sql as $$ ${b} $$;\n`;
    const chain = Array.from({ length: NAMES }, (_, i) => fn(`f_${i}`, i + 1 < NAMES ? `select f_${i + 1}()` : 'select 1')).join('');
    const sources = Object.fromEntries(Array.from({ length: SOURCES }, (_, i) => [`src/s${i}.ts`, Array.from({ length: 300 }, (_, j) => `export const v${j} = "value ${j} of file ${i}"; // note ${j}\n`).join('')]));
    const dir = repo(cfg, { 'migrations/001.sql': chain, 'tests/a.test.ts': 'await rpc("f_0");', ...sources });
    write(dir, 'migrations/002.sql', fn(`f_${NAMES - 1}`, 'select 2'));
    const t0 = Date.now();
    const r = spawnSync('node', [path.join(SCRIPTS, 'affected-tests.mjs'), 'HEAD'], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    const ms = Date.now() - t0;
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).files, ['tests/a.test.ts']);
    assert.ok(ms < LIMIT_MS, `took ${ms} ms`);
  });
});
