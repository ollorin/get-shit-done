'use strict';

// WP5 and WP6: the affected-specs and affected-tests selectors of the base preset (scripts/lib/affected.mjs).

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const SCRIPTS = path.join(__dirname, '..', 'presets', 'base', 'scripts');
const load = () => import(pathToFileURL(path.join(SCRIPTS, 'lib', 'affected.mjs')).href);

const SPECS = {
  file_pattern: '^e2e/.*\\.spec\\.ts$',
  always_run: ['e2e/smoke.spec.ts'],
  fallback: ['^app/layout\\.tsx$', '^styles/', '^e2e/helpers/', '^playwright\\.config\\.ts$', '^db/seed\\.sql$'],
  map: [{ match: '^app/([a-z]+)/page\\.tsx$', files: ['e2e/$1.spec.ts'] }],
};
const TESTS = {
  file_pattern: '^tests/.*\\.test\\.ts$',
  always_run: ['tests/scan-sources.test.ts'],
  fallback: ['^package\\.json$'],
  map: [{ match: '^db/migrations/', files: ['tests/db/cycle.test.ts'] }],
};
const ALL_SPECS = ['e2e/smoke.spec.ts', 'e2e/cart.spec.ts', 'e2e/login.spec.ts', 'e2e/helpers/x.ts'];
const ALL_TESTS = ['tests/scan-sources.test.ts', 'tests/db/cycle.test.ts', 'tests/unit/a.test.ts', 'tests/unit/scan-b.test.ts'];

async function selectResult(raw, all, changed, texts = null) {
  const { parseSelectorConfig, selectAffected, buildGraph } = await load();
  const config = parseSelectorConfig(raw, 'k');
  assert.ok(config.ok, config.error);
  const adapters = config.value.derive?.adapters;
  const extra = texts && adapters ? adapters.reduce((acc, ad) => ({ ...acc, ...(ad.context?.(all, (f) => texts.get(f)) ?? {}) }), {}) : {};
  const graph = texts && { texts, ...buildGraph(texts, new Set(all), config.value.derive.aliases, { adapters, ...extra }) };
  return selectAffected({ changed, all, config: config.value, graph });
}

async function select(raw, all, changed, texts = null) {
  const r = await selectResult(raw, all, changed, texts);
  assert.ok(r.ok, r.error);
  return r.value;
}

describe('affected-specs selection', () => {
  test('a changed spec selects itself and the always-run set', async () => {
    const r = await select(SPECS, ALL_SPECS, ['e2e/login.spec.ts']);
    assert.deepStrictEqual(r, { full: false, files: ['e2e/login.spec.ts', 'e2e/smoke.spec.ts'], buckets: [], reason: 'changed paths mapped', why: [] });
  });

  test('a route pattern maps a changed page to its spec; a path that expands to no known file, or matches nothing, is full: true with only the always-run set', async () => {
    assert.deepStrictEqual((await select(SPECS, ALL_SPECS, ['app/cart/page.tsx'])).files, ['e2e/cart.spec.ts', 'e2e/smoke.spec.ts']);
    const noSpec = await select(SPECS, ALL_SPECS, ['app/nowhere/page.tsx']);
    assert.strictEqual(noSpec.full, true);
    assert.strictEqual(noSpec.reason, 'unmapped path app/nowhere/page.tsx');
    const wallet = await select(TESTS, ALL_TESTS, ['src/wallet.ts']);
    assert.strictEqual(wallet.full, true);
    assert.strictEqual(wallet.reason, 'unmapped path src/wallet.ts');
    assert.deepStrictEqual(wallet.files, ['tests/scan-sources.test.ts']);
  });

  test('a deleted candidate (in no file list) is a candidate itself, not an unmapped path', async () => {
    const r = await select(SPECS, ALL_SPECS, ['e2e/gone.spec.ts']);
    assert.strictEqual(r.full, false);
  });

  test('no changes returns the always-run set', async () => {
    assert.deepStrictEqual((await select(SPECS, ALL_SPECS, [])).files, ['e2e/smoke.spec.ts']);
  });

  test('every fallback path marks full: true and keeps the mapped selection', async () => {
    for (const p of ['app/layout.tsx', 'styles/a.css', 'e2e/helpers/x.ts', 'playwright.config.ts', 'db/seed.sql']) {
      const r = await select(SPECS, ALL_SPECS, ['app/cart/page.tsx', p]);
      assert.strictEqual(r.full, true, p);
      assert.deepStrictEqual(r.files, ['e2e/cart.spec.ts', 'e2e/smoke.spec.ts']);
    }
  });
});

describe('derived spec selection, widening buckets and the empty-selection error', () => {
  const UI = {
    file_pattern: '^e2e/.*\\.spec\\.ts$',
    always_run: ['e2e/smoke.spec.ts'],
    fallback: ['^e2e/global-setup\\.ts$'],
    map: [{ match: '^src/middleware\\.ts$', buckets: ['admin', 'shop'] }, { match: '^db/', buckets: ['ghost'] }],
    bucket_files: { admin: '^e2e/admin-', shop: '^e2e/(cart|login)\\.spec\\.ts$', ghost: '^e2e/none-' },
    derive: { sources: '^(src|e2e)/', routes: '^src/pages/(.+?)(?:/index)?\\.astro$', aliases: { '@/': 'src/' } },
  };
  const FILES = {
    'src/pages/cart/index.astro': 'import Basket from "../../components/Basket.astro";',
    'src/pages/admin/staff/index.astro': 'import { grid } from "@/lib/grid";',
    'src/components/Basket.astro': 'import { price } from "../lib/price";',
    'src/lib/price.ts': 'export const price = 1;',
    'src/lib/grid.ts': 'export const grid = 1;',
    'src/lib/dead.ts': 'export const dead = 1;',
    'src/middleware.ts': 'import { session } from "./lib/session";',
    'src/lib/session.ts': 'export const session = 1;',
    'e2e/cart.spec.ts': 'import { go } from "./helpers/nav"; test("cart", () => go("/en/cart/"));',
    'e2e/login.spec.ts': 'test("login", () => page.goto("/en/login/"));',
    'e2e/admin-staff.spec.ts': 'test("staff", () => page.goto("/admin/staff"));',
    'e2e/admin-media.spec.ts': 'test("media", () => page.goto("/admin/staff-media"));',
    'e2e/smoke.spec.ts': 'import "./global-setup";',
    'e2e/helpers/nav.ts': 'export const go = () => 1;',
    'e2e/global-setup.ts': 'export default 1;',
  };
  const ALL = Object.keys(FILES);
  const TEXTS = new Map(Object.entries(FILES));
  const ui = (changed) => select(UI, ALL, changed, TEXTS);

  test('a changed component selects the spec that names the route of a page importing it; an alias import is followed', async () => {
    assert.deepStrictEqual((await ui(['src/lib/price.ts'])).files, ['e2e/cart.spec.ts', 'e2e/smoke.spec.ts']);
    const staff = await ui(['src/lib/grid.ts']);
    assert.deepStrictEqual(staff.files, ['e2e/admin-staff.spec.ts', 'e2e/smoke.spec.ts'], '/admin/staff-media is another route');
    assert.strictEqual(staff.full, false);
  });

  test('a route named only in an imported harness file selects no spec', async () => {
    const texts = new Map([...TEXTS, ['e2e/login.spec.ts', 'import "./registry";'], ['e2e/registry.ts', 'import "./helpers/admin-nav"; export const PAGES = ["/admin/staff"];'], ['e2e/helpers/admin-nav.ts', 'go("/admin/staff")']]);
    const r = await select({ ...UI, fallback: ['^e2e/registry\\.ts$'] }, [...ALL, 'e2e/registry.ts', 'e2e/helpers/admin-nav.ts'], ['src/lib/grid.ts'], texts);
    assert.deepStrictEqual(r.files, ['e2e/admin-staff.spec.ts', 'e2e/smoke.spec.ts']);
  });

  test('a route named only in an application file the spec imports selects no spec', async () => {
    const texts = new Map([...TEXTS, ['src/lib/paths.ts', 'export const P = "/admin/staff";'], ['src/pages/cart/index.astro', 'import "../../components/Basket.astro"; import "../../lib/paths";'], ['e2e/login.spec.ts', 'import "../src/lib/paths";']]);
    const r = await select(UI, [...ALL, 'src/lib/paths.ts'], ['src/lib/grid.ts'], texts);
    assert.deepStrictEqual(r.files, ['e2e/admin-staff.spec.ts', 'e2e/smoke.spec.ts']);
    const outside = new Map([...TEXTS, ['tools/seed.mjs', 'const INVITE = "/admin/staff";'], ['e2e/login.spec.ts', 'import "../tools/seed.mjs";']]);
    const viaSeed = await select({ ...UI, derive: { ...UI.derive, sources: '^(src|e2e|tools)/' } }, [...ALL, 'tools/seed.mjs'], ['src/lib/grid.ts'], outside);
    assert.deepStrictEqual(viaSeed.files, ['e2e/admin-staff.spec.ts', 'e2e/smoke.spec.ts'], 'a file outside the spec directory is not read');
  });

  test('route prefixes drop groups and leading dynamics, and truncate at a later dynamic segment', async () => {
    const files = {
      'src/pages/[locale]/wallet/index.astro': '',
      'src/pages/(dashboard)/analytics/index.astro': '',
      'src/pages/(dashboard)/bonus/campaigns/[id]/edit/index.astro': '',
      'src/pages/wallet/[id].astro': '',
      'src/pages/games/index.astro': '',
      'e2e/wallet.spec.ts': 'test("w", () => page.goto("/wallet"));',
      'e2e/analytics.spec.ts': 'test("a", () => page.goto("/analytics"));',
      'e2e/bonus-campaigns.spec.ts': 'test("b", () => page.goto("/bonus/campaigns/7/edit"));',
      'e2e/games.spec.ts': 'test("g", () => page.goto("/games"));',
      'e2e/smoke.spec.ts': 'test("s", () => {});',
    };
    const all = Object.keys(files);
    const texts = new Map(Object.entries(files));
    const cases = [
      ['src/pages/[locale]/wallet/index.astro', 'e2e/wallet.spec.ts'],
      ['src/pages/(dashboard)/analytics/index.astro', 'e2e/analytics.spec.ts'],
      ['src/pages/(dashboard)/bonus/campaigns/[id]/edit/index.astro', 'e2e/bonus-campaigns.spec.ts'],
      ['src/pages/wallet/[id].astro', 'e2e/wallet.spec.ts'],
      ['src/pages/games/index.astro', 'e2e/games.spec.ts'],
    ];
    for (const [changed, spec] of cases) {
      const r = await select(UI, all, [changed], texts);
      assert.deepStrictEqual([...r.files].sort(), [spec, 'e2e/smoke.spec.ts'].sort(), changed);
    }
  });

  test('a changed helper selects every spec that imports it', async () => {
    assert.deepStrictEqual((await ui(['e2e/helpers/nav.ts'])).files, ['e2e/cart.spec.ts', 'e2e/smoke.spec.ts']);
  });

  // Captured from the selector before the language-adapter split: every fixture file as the one changed path.
  const BEFORE_SPLIT = {"src/pages/cart/index.astro":{"full":false,"files":["e2e/cart.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"src/pages/admin/staff/index.astro":{"full":false,"files":["e2e/admin-staff.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"src/components/Basket.astro":{"full":false,"files":["e2e/cart.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"src/lib/price.ts":{"full":false,"files":["e2e/cart.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"src/lib/grid.ts":{"full":false,"files":["e2e/admin-staff.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"src/lib/dead.ts":{"full":false,"files":["e2e/admin-media.spec.ts","e2e/admin-staff.spec.ts","e2e/cart.spec.ts","e2e/login.spec.ts","e2e/smoke.spec.ts"],"buckets":["admin","ghost","shop"],"reason":"unmapped path src/lib/dead.ts widens to every named bucket","why":[]},"src/middleware.ts":{"full":false,"files":["e2e/admin-media.spec.ts","e2e/admin-staff.spec.ts","e2e/cart.spec.ts","e2e/login.spec.ts","e2e/smoke.spec.ts"],"buckets":["admin","shop"],"reason":"changed paths mapped","why":["src/middleware.ts: buckets admin, shop by the map entries of src/middleware.ts"]},"src/lib/session.ts":{"full":false,"files":["e2e/admin-media.spec.ts","e2e/admin-staff.spec.ts","e2e/cart.spec.ts","e2e/login.spec.ts","e2e/smoke.spec.ts"],"buckets":["admin","shop"],"reason":"changed paths mapped","why":["src/lib/session.ts: buckets admin, shop by the map entries of src/middleware.ts"]},"e2e/cart.spec.ts":{"full":false,"files":["e2e/cart.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"e2e/login.spec.ts":{"full":false,"files":["e2e/login.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"e2e/admin-staff.spec.ts":{"full":false,"files":["e2e/admin-staff.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"e2e/admin-media.spec.ts":{"full":false,"files":["e2e/admin-media.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"e2e/smoke.spec.ts":{"full":false,"files":["e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"e2e/helpers/nav.ts":{"full":false,"files":["e2e/cart.spec.ts","e2e/smoke.spec.ts"],"buckets":[],"reason":"changed paths mapped","why":[]},"e2e/global-setup.ts":{"full":false,"files":["e2e/admin-media.spec.ts","e2e/admin-staff.spec.ts","e2e/cart.spec.ts","e2e/login.spec.ts","e2e/smoke.spec.ts"],"buckets":["admin","ghost","shop"],"reason":"fallback path e2e/global-setup.ts widens to every named bucket","why":[]}};

  test('the adapter split changes no selection: every fixture path selects what it selected before', async () => {
    for (const f of ALL) assert.deepStrictEqual(await ui([f]), BEFORE_SPLIT[f], f);
  });

  test('a path no spec reaches widens to its named buckets through an importer; one reached by nothing widens to every named bucket', async () => {
    const r = await ui(['src/lib/session.ts']);
    assert.strictEqual(r.full, false);
    assert.deepStrictEqual(r.buckets, ['admin', 'shop']);
    assert.deepStrictEqual(r.files, ['e2e/admin-media.spec.ts', 'e2e/admin-staff.spec.ts', 'e2e/cart.spec.ts', 'e2e/login.spec.ts', 'e2e/smoke.spec.ts']);
    const UI3 = { ...UI, map: [...UI.map, { match: '^src/lib/session\\.ts$', buckets: ['admin'] }] };
    assert.deepStrictEqual((await select(UI3, ALL, ['src/lib/session.ts'], TEXTS)).buckets, ['admin'], 'its own entry beats the importer entry');
    const dead = await ui(['src/lib/dead.ts']);
    assert.deepStrictEqual(dead, { full: false, files: ['e2e/admin-media.spec.ts', 'e2e/admin-staff.spec.ts', 'e2e/cart.spec.ts', 'e2e/login.spec.ts', 'e2e/smoke.spec.ts'], buckets: ['admin', 'ghost', 'shop'], reason: 'unmapped path src/lib/dead.ts widens to every named bucket', why: [] });
  });

  test('a harness change widens to every named bucket, never the whole suite; a file the harness imports selects its importing specs', async () => {
    const all = [...ALL, 'e2e/orphan.spec.ts'];
    const r = await select(UI, all, ['e2e/global-setup.ts'], TEXTS);
    assert.deepStrictEqual(r, { full: false, files: ['e2e/admin-media.spec.ts', 'e2e/admin-staff.spec.ts', 'e2e/cart.spec.ts', 'e2e/login.spec.ts', 'e2e/smoke.spec.ts'], buckets: ['admin', 'ghost', 'shop'], reason: 'fallback path e2e/global-setup.ts widens to every named bucket', why: [] });
    const UI2 = { ...UI, fallback: ['^src/pages/cart/'] };
    const viaImport = await select(UI2, ALL, ['src/lib/price.ts'], TEXTS);
    assert.deepStrictEqual(viaImport, { full: false, files: ['e2e/cart.spec.ts', 'e2e/smoke.spec.ts'], buckets: [], reason: 'changed paths mapped', why: [] });
  });

  test('a migration selects through the files naming its objects plus the rule buckets of each object; an unparsed statement widens', async () => {
    const { parseSelectorConfig, selectAffected, importGraph } = await load();
    const raw = { ...UI, derive: { ...UI.derive, migrations: { match: '^db/m/', objects: [{ match: '^shop\\.', buckets: ['shop'] }] } } };
    const config = parseSelectorConfig(raw, 'k').value;
    const texts = new Map([...TEXTS, ['src/lib/grid.ts', 'export const grid = () => sql`select shop.price_of(1)`;']]);
    const sql = new Map([
      ['db/m/1.sql', "begin;\n-- shop.ledger in a comment\nalter function shop.price_of(int) set lock_timeout = '1s';\ncommit;"],
      ['db/m/2.sql', 'create table shop.ledger (id int);\ncreate index on shop.ledger (id);'],
      ['db/m/3.sql', 'do $$ begin perform shop.price_of(1); end $$;'],
      ['db/m/4.sql', 'create table till.ledger (id int);'],
    ]);
    const all = [...ALL, ...sql.keys()];
    const graph = { texts, sql, deps: importGraph(texts, new Set(all), config.derive.aliases) };
    const pick = (p) => selectAffected({ changed: [p], all, config, graph }).value;
    assert.deepStrictEqual(pick('db/m/1.sql').files, ['e2e/admin-staff.spec.ts', 'e2e/cart.spec.ts', 'e2e/login.spec.ts', 'e2e/smoke.spec.ts']);
    assert.deepStrictEqual(pick('db/m/1.sql').buckets, ['shop'], 'a named object still adds its rule buckets');
    assert.deepStrictEqual(pick('db/m/2.sql').buckets, ['shop']);
    assert.deepStrictEqual(pick('db/m/2.sql').why, ['db/m/2.sql: shop.ledger buckets shop; named by no file']);
    assert.deepStrictEqual(pick('db/m/3.sql').buckets, ['admin', 'ghost', 'shop']);
    assert.deepStrictEqual(pick('db/m/4.sql').buckets, ['admin', 'ghost', 'shop'], 'an object no rule names');
    assert.match(parseSelectorConfig({ ...raw, derive: { ...raw.derive, migrations: { match: 'x', objects: [{ match: 'y', buckets: ['nope'] }] } } }, 'k').error, /bucket_files/);
  });

  test('a config with empty always_run and fallback and no map, bucket_files or migration objects is valid', async () => {
    const { parseSelectorConfig, selectAffected, importGraph } = await load();
    const raw = { file_pattern: UI.file_pattern, always_run: [], fallback: [], derive: { ...UI.derive, migrations: { match: '^db/m/' } } };
    const parsed = parseSelectorConfig(raw, 'k');
    assert.ok(parsed.ok, parsed.error);
    const texts = new Map([...TEXTS, ['src/lib/grid.ts', 'export const grid = () => sql`select shop.price_of(1)`;']]);
    const sql = new Map([['db/m/1.sql', 'alter function shop.price_of(int) set lock_timeout = 1;']]);
    const all = [...ALL, ...sql.keys()];
    const graph = { texts, sql, deps: importGraph(texts, new Set(all), parsed.value.derive.aliases) };
    const r = selectAffected({ changed: ['db/m/1.sql'], all, config: parsed.value, graph });
    assert.ok(r.ok, r.error);
    assert.deepStrictEqual([r.value.full, r.value.buckets, r.value.files, r.value.why], [false, [], ['e2e/admin-staff.spec.ts'], []]);
  });

  test('sqlObjects reads top-level statements only; an unqualified object is an error value', async () => {
    const { sqlObjects } = await load();
    const text = "-- x.y\ncreate or replace function a.f() returns int as $b$ select c.g(); $b$ language sql;\ncomment on table a.t is 'd.e; f';";
    assert.deepStrictEqual(sqlObjects(text).value, ['a.f', 'a.t']);
    assert.strictEqual(sqlObjects('create table t (id int);').ok, false);
    assert.strictEqual(sqlObjects('drop table if exists a.t, b.u;').ok, false, 'a list of targets');
    assert.strictEqual(sqlObjects('revoke all on function a.f(int), b.g() from public;').ok, false);
    assert.deepStrictEqual(sqlObjects('create trigger x after insert on a.t for each row execute function b.f();').value, ['a.t', 'b.f']);
    const { parseSelectorConfig } = await load();
    const extra = { ...SPECS, bucket_files: { s: 'x' }, derive: { sources: 'x', routes: 'x', migrations: { match: 'x', objects: [{ match: 'y', buckets: ['s'] }], extra: 1 } } };
    assert.strictEqual(parseSelectorConfig(extra, 'k').ok, false, 'an unknown migrations key');
  });

  test('a source change whose buckets match no spec is an error value, not a pass', async () => {
    const r = await selectResult(UI, ALL, ['db/m.sql'], TEXTS);
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /^empty selection/);
    assert.ok((await selectResult(UI, ALL, ['e2e/gone.spec.ts'], TEXTS)).ok, 'a deleted spec alone is no source change');
  });

  test('a map bucket without a bucket_files entry, and a malformed derive block, are config errors', async () => {
    const { parseSelectorConfig } = await load();
    assert.match(parseSelectorConfig({ ...UI, bucket_files: { admin: 'x' } }, 'k').error, /bucket shop has no k\.bucket_files entry/);
    assert.strictEqual(parseSelectorConfig({ ...UI, derive: { sources: '(', routes: 'x' } }, 'k').ok, false);
    assert.strictEqual(parseSelectorConfig({ ...UI, derive: { sources: 'x', routes: 'x', aliases: { '@/': 1 } } }, 'k').ok, false);
  });
});

describe('selection record and run plan', () => {
  const CANDIDATES = ['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/c.spec.ts'];
  const SELECTION = { full: false, files: ['e2e/a.spec.ts'], buckets: [], reason: 'changed paths mapped' };

  test('the review only adds; NOT RUN lists the rest; full: true runs the selection as it is; an empty run has no arguments', async () => {
    const { planRun } = await load();
    const r = planRun({ selection: SELECTION, candidates: CANDIDATES, additions: [{ file: 'e2e/c.spec.ts', reason: 'r' }] });
    assert.deepStrictEqual(r.value, { run: ['e2e/a.spec.ts', 'e2e/c.spec.ts'], notRun: ['e2e/b.spec.ts'], dropped: [], args: ['e2e/a.spec.ts', 'e2e/c.spec.ts'] });
    assert.deepStrictEqual(planRun({ selection: { ...SELECTION, full: true }, candidates: CANDIDATES, additions: [] }).value.args, ['e2e/a.spec.ts']);
    assert.deepStrictEqual(planRun({ selection: { ...SELECTION, files: [] }, candidates: CANDIDATES, additions: [] }).value, { run: [], notRun: CANDIDATES, dropped: [], args: [] });
    assert.strictEqual(planRun({ selection: SELECTION, candidates: CANDIDATES, additions: [{ file: 'x.ts', reason: 'r' }] }).ok, false);
  });

  test('a record without one base, without a review verdict, or with a reasonless addition is an error', async () => {
    const { parseSelectionRecord } = await load();
    assert.deepStrictEqual(parseSelectionRecord('base: main\nreview: add\nadd: e2e/b.spec.ts # shared header\n').value,
      { base: 'main', additions: [{ file: 'e2e/b.spec.ts', reason: 'shared header' }], keeps: [] });
    for (const bad of ['review: ok\n', 'base: main\n', 'base: --x\nreview: ok\n', 'base: main\nreview: add\nadd: e2e/b.spec.ts\n', 'base: main\nreview: add\n', 'base: main\nreview: ok\nadd: e2e/b.spec.ts # r\n']) {
      assert.strictEqual(parseSelectionRecord(bad).ok, false, bad);
    }
  });

  const OWNER = { id: 'D-7', kind: 'decision', source: 'owner-chat', status: 'active', answer: 'the record .planning/ui-selection.txt runs a scope' };
  const REC = '.planning/ui-selection.txt';
  test('a scope line naming an active owner decision replaces the derived set; the review still adds', async () => {
    const { ownerDecision, parseSelectionRecord, planRun } = await load();
    const record = parseSelectionRecord('base: main\nreview: add\nadd: e2e/a.spec.ts # r\nscope: e2e/c*.spec.ts # D-7\n');
    assert.deepStrictEqual(record.value.scope, { patterns: ['e2e/c*.spec.ts'], decision: 'D-7' });
    assert.deepStrictEqual(ownerDecision([OWNER], 'D-7', REC), { ok: true, value: 'D-7' });
    assert.strictEqual(ownerDecision([{ ...OWNER, source: 'CEO 2026-11-14' }], 'D-7', REC, 'CEO').ok, true);
    assert.strictEqual(ownerDecision([{ ...OWNER, source: 'CEO 2026-11-14' }], 'D-7', REC).ok, false, 'a title the project does not name is not the owner');
    const r = planRun({ selection: SELECTION, candidates: CANDIDATES, additions: record.value.additions, scope: record.value.scope });
    assert.deepStrictEqual(r.value.run, ['e2e/a.spec.ts', 'e2e/c.spec.ts']);
  });

  test('a scope line cites a new-shape D- id as its decision; a numbered id still parses; a non-id is refused', async () => {
    const { parseSelectionRecord } = await load();
    assert.deepStrictEqual(parseSelectionRecord('base: main\nreview: ok\nscope: e2e/c*.spec.ts # D-k3f9xq\n').value.scope, { patterns: ['e2e/c*.spec.ts'], decision: 'D-k3f9xq' });
    assert.strictEqual(parseSelectionRecord('base: main\nreview: ok\nscope: e2e/c*.spec.ts # D-7\n').value.scope.decision, 'D-7');
    assert.strictEqual(parseSelectionRecord('base: main\nreview: ok\nscope: e2e/c*.spec.ts # D-xyz\n').ok, false);
  });

  test('a scope decision that is unknown, inactive, an assumption, not the owner\'s or names another record is an error', async () => {
    const { ownerDecision, parseSelectionRecord } = await load();
    for (const rows of [[], [OWNER, { ...OWNER, status: 'superseded' }], [{ ...OWNER, kind: 'assumption' }], [{ ...OWNER, source: 'opus-ruling' }], [{ ...OWNER, id: 'D-8' }], [{ ...OWNER, answer: 'phases/45/captures/ui-selection.txt' }]]) {
      assert.deepStrictEqual(ownerDecision(rows, 'D-7', REC), { ok: false, error: `scope decision D-7 is not an active owner decision in the ledger naming ${REC}` }, JSON.stringify(rows));
    }
    for (const answer of [`x${REC}`, `${REC}.bak`, `a/${REC}`, `${REC}/x`]) {
      assert.strictEqual(ownerDecision([{ ...OWNER, answer }], 'D-7', REC).ok, false, `the record named only as part of ${answer}`);
    }
    assert.strictEqual(ownerDecision([{ ...OWNER, answer: `record (${REC}), runs` }], 'D-7', REC).ok, true);
    for (const bad of ['scope: e2e/a.spec.ts', 'scope: ../e2e/a.spec.ts # D-7', 'scope: /e2e/a.spec.ts # D-7']) {
      assert.strictEqual(parseSelectionRecord(`base: main\nreview: ok\n${bad}\n`).ok, false, bad);
    }
  });

  test('NOT RUN lists the selected specs a scope drops apart from those never selected; a pattern matching nothing is an error', async () => {
    const { planRun } = await load();
    const wide = { ...SELECTION, files: ['e2e/a.spec.ts', 'e2e/b.spec.ts'] };
    const r = planRun({ selection: wide, candidates: CANDIDATES, additions: [], scope: { patterns: ['e2e/b.spec.ts'], decision: 'D-7' } });
    assert.deepStrictEqual([r.value.run, r.value.dropped, r.value.notRun], [['e2e/b.spec.ts'], ['e2e/a.spec.ts'], ['e2e/c.spec.ts']]);
    assert.strictEqual(planRun({ selection: wide, candidates: CANDIDATES, additions: [], scope: { patterns: ['e2e/z*.spec.ts'], decision: 'D-7' } }).ok, false);
  });
});

describe('affected-tests selection', () => {
  test('no-diff base returns the always-run set', async () => {
    const r = await select(TESTS, ALL_TESTS, []);
    assert.deepStrictEqual(r, { full: false, files: ['tests/scan-sources.test.ts'], buckets: [], reason: 'no changes: always-run set', why: [] });
  });

  test('a fallback path marks full: true but selects only the always-run, changed and mapped files', async () => {
    const r = await select(TESTS, ALL_TESTS, ['package.json', 'tests/unit/a.test.ts', 'db/migrations/m.sql']);
    assert.strictEqual(r.full, true);
    assert.deepStrictEqual(r.files, ['tests/db/cycle.test.ts', 'tests/scan-sources.test.ts', 'tests/unit/a.test.ts']);
  });

  test('a changed migration selects the cycle test', async () => {
    const r = await select(TESTS, ALL_TESTS, ['db/migrations/20260101_x.sql']);
    assert.deepStrictEqual(r.files, ['tests/db/cycle.test.ts', 'tests/scan-sources.test.ts']);
  });

  test('a changed source-scanning test selects itself', async () => {
    const r = await select(TESTS, ALL_TESTS, ['tests/unit/scan-b.test.ts']);
    assert.deepStrictEqual(r.files, ['tests/scan-sources.test.ts', 'tests/unit/scan-b.test.ts']);
  });
});

describe('affected buckets', () => {
  const BUCKETED = { ...TESTS, map: [...TESTS.map, { match: '^src/pay/', files: [], buckets: ['db', 'pay'] }, { match: '^src/pay/fx', buckets: ['fx'] }, { match: '^src/fx/', buckets: ['fx'] }] };

  test('buckets are the sorted unique union over the entries the changed paths match', async () => {
    const r = await select(BUCKETED, ALL_TESTS, ['src/pay/fx.ts', 'src/fx/rate.ts', 'db/migrations/m.sql']);
    assert.deepStrictEqual(r, { full: false, files: ['tests/db/cycle.test.ts', 'tests/scan-sources.test.ts'], buckets: ['db', 'fx', 'pay'], reason: 'changed paths mapped', why: ['src/pay/fx.ts: buckets db, fx, pay by the map entries of src/pay/fx.ts', 'src/fx/rate.ts: buckets fx by the map entries of src/fx/rate.ts'] });
  });

  test('a path matched only by a buckets entry counts as mapped', async () => {
    const r = await select(BUCKETED, ALL_TESTS, ['src/fx/rate.ts']);
    assert.strictEqual(r.full, false);
    assert.deepStrictEqual(r.buckets, ['fx']);
  });

  test('full: true keeps the mapped buckets', async () => {
    const r = await select(BUCKETED, ALL_TESTS, ['src/fx/rate.ts', 'package.json']);
    assert.strictEqual(r.full, true);
    assert.deepStrictEqual(r.buckets, ['fx']);
  });

  test('a shell-shaped, empty or overlong bucket name, and an entry with neither files nor buckets, are error values', async () => {
    const { parseSelectorConfig } = await load();
    for (const bad of ['a;rm -rf /', '--all', '', 'x y', '$(id)', 'a'.repeat(65)]) {
      assert.strictEqual(parseSelectorConfig({ file_pattern: 'x', map: [{ match: 'a', buckets: [bad] }] }, 'k').ok, false, bad);
    }
    assert.strictEqual(parseSelectorConfig({ file_pattern: 'x', map: [{ match: 'a', files: [], buckets: [] }] }, 'k').ok, false);
  });
});

describe('ignore list', () => {
  const cfg = { ...TESTS, ignore: ['^\\.planning/', '\\.md$'] };

  test('an ignored path affects no test and does not force a full run', async () => {
    const r = await select(cfg, ALL_TESTS, ['.planning/STATE.md', 'README.md', 'tests/unit/a.test.ts']);
    assert.strictEqual(r.full, false);
    assert.deepStrictEqual(r.files, ['tests/scan-sources.test.ts', 'tests/unit/a.test.ts']);
  });

  test('a fallback match beats ignore, and a non-ignored unmapped path is still full', async () => {
    const both = { ...cfg, fallback: ['^docs/gate\\.md$'] };
    assert.strictEqual((await select(both, ALL_TESTS, ['docs/gate.md'])).full, true);
    assert.strictEqual((await select(cfg, ALL_TESTS, ['src/x.ts'])).full, true);
  });

  test('a malformed ignore list is a config error', async () => {
    const { parseSelectorConfig } = await load();
    assert.strictEqual(parseSelectorConfig({ ...TESTS, ignore: ['['] }, 'k').ok, false);
    assert.strictEqual(parseSelectorConfig({ ...TESTS, ignore: 'x' }, 'k').ok, false);
  });
});

describe('selector config validation', () => {
  test('missing config, a bad regex and a malformed map are error values', async () => {
    const { parseSelectorConfig } = await load();
    assert.strictEqual(parseSelectorConfig(undefined, 'k').ok, false);
    assert.strictEqual(parseSelectorConfig({ file_pattern: '(' }, 'k').ok, false);
    assert.strictEqual(parseSelectorConfig({ file_pattern: 'x', fallback: ['['] }, 'k').ok, false);
    assert.strictEqual(parseSelectorConfig({ file_pattern: 'x', map: [{ match: 'a' }] }, 'k').ok, false);
  });
});

describe('selector CLIs on a temp git repo', () => {
  const dirs = [];
  afterEach(() => { while (dirs.length > 0) fs.rmSync(dirs.pop(), { recursive: true, force: true }); });

  function repo() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-affected-'));
    dirs.push(dir);
    const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    fs.mkdirSync(path.join(dir, '.planning'));
    fs.writeFileSync(path.join(dir, '.planning', 'config.json'), JSON.stringify({ stack: { affected: { specs: SPECS, tests: TESTS } } }));
    for (const f of [...ALL_SPECS, ...ALL_TESTS]) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), 'x');
    }
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    return dir;
  }
  const run = (dir, script, ...args) => spawnSync('node', [path.join(SCRIPTS, script), ...args], { cwd: dir, encoding: 'utf8' });
  const gitIn = (dir, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
  const write = (dir, rel, text = 'n') => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  const filesOf = (r) => JSON.parse(r.stdout).files;

  test('clean tree prints the always-run set; an edited spec and an untracked spec are selected', () => {
    const dir = repo();
    assert.deepStrictEqual(filesOf(run(dir, 'affected-specs.mjs', 'HEAD')), ['e2e/smoke.spec.ts']);
    fs.writeFileSync(path.join(dir, 'e2e', 'cart.spec.ts'), 'y');
    assert.deepStrictEqual(filesOf(run(dir, 'affected-specs.mjs', 'HEAD')), ['e2e/cart.spec.ts', 'e2e/smoke.spec.ts']);
    write(dir, 'e2e/new.spec.ts');
    assert.deepStrictEqual(filesOf(run(dir, 'affected-specs.mjs', 'HEAD')), ['e2e/cart.spec.ts', 'e2e/new.spec.ts', 'e2e/smoke.spec.ts']);
    const other = repo();
    write(other, 'db/migrations/m.sql', 'z');
    assert.deepStrictEqual(filesOf(run(other, 'affected-tests.mjs', 'HEAD')), ['tests/db/cycle.test.ts', 'tests/scan-sources.test.ts']);
  });

  test('run-selected-specs runs the selection plus the review additions and lists what it does not run', () => {
    const dir = repo();
    fs.writeFileSync(path.join(dir, 'e2e', 'cart.spec.ts'), 'y');
    write(dir, '.git/rec.txt', 'base: HEAD\nreview: add\nadd: e2e/login.spec.ts # shares the cart header\n');
    const echo = ['node', '-e', 'process.stdout.write("ARGS" + JSON.stringify(process.argv.slice(1)))'];
    const r = run(dir, 'run-selected-specs.mjs', '.git/rec.txt', '--', ...echo);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /ARGS\["e2e\/cart\.spec\.ts","e2e\/login\.spec\.ts","e2e\/smoke\.spec\.ts"\]$/m);
    assert.match(r.stdout, /NOT RUN 0 /);
    write(dir, '.git/bad.txt', 'base: HEAD\n');
    const bad = run(dir, 'run-selected-specs.mjs', '.git/bad.txt', '--', ...echo);
    assert.strictEqual(bad.status, 2);
    assert.doesNotMatch(bad.stdout, /ARGS/);
  });

  test('a run over the budget needs one keep line per extra spec naming a changed path and a behaviour; review: ok alone is refused; the saved record is written either way', () => {
    const dir = repo();
    write(dir, '.planning/config.json', JSON.stringify({ stack: { affected: { specs: { ...SPECS, budget: { max_files: 1 } } } } }));
    fs.writeFileSync(path.join(dir, 'e2e', 'cart.spec.ts'), 'y');
    const echo = ['node', '-e', 'process.stdout.write("RAN")'];
    const attempt = (record) => {
      write(dir, '.git/rec.txt', record);
      return run(dir, 'run-selected-specs.mjs', '.git/rec.txt', '--', ...echo);
    };
    const bare = attempt('base: HEAD\nreview: ok\n');
    assert.strictEqual(bare.status, 2);
    assert.match(bare.stderr, /exceed the budget of 1/);
    assert.doesNotMatch(bare.stdout, /RAN$/);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, '.git/rec.txt.selection.json'), 'utf8')).budget.outcome, 'refused');
    assert.strictEqual(attempt('base: HEAD\nreview: ok\nkeep: e2e/cart.spec.ts # because\n').status, 2, 'a keep line with no path and behaviour is not a reason');
    const kept = attempt('base: HEAD\nreview: ok\nkeep: e2e/cart.spec.ts # e2e/cart.spec.ts: the cart total renders\n');
    assert.strictEqual(kept.status, 0, kept.stderr);
    assert.match(kept.stdout, /BUDGET kept over budget/);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, '.git/rec.txt.selection.json'), 'utf8'));
    assert.deepStrictEqual([saved.budget.outcome, saved.keeps.length], ['kept over budget', 1]);
    assert.strictEqual(attempt('base: HEAD\nreview: ok\nkeep: e2e/login.spec.ts # e2e/cart.spec.ts: x y\n').status, 2, 'a keep for a spec that does not run is refused');
  });

  test('run-selected-specs honours a scope only on an active owner decision in the ledger and prints what it drops', () => {
    const dir = repo();
    const rows = [{ id: 'D-1', kind: 'decision', source: 'owner-chat', status: 'active', answer: '.git/rec.txt and .git/rec2.txt' }, { id: 'D-2', kind: 'decision', source: 'owner-chat', status: 'superseded', answer: '.git/rec.txt and .git/rec2.txt' }, { id: 'D-3', kind: 'decision', source: 'Chief 2026-12-01', status: 'active', answer: '.git/rec3.txt' }];
    write(dir, '.planning/DECISIONS.md', require('./decisions.js').render(rows.map((r) => ({ ...r, phases: ['1'], question: 'q' }))));
    write(dir, '.planning/config.json', JSON.stringify({ project: { owner_title: 'Chief' }, stack: { affected: { specs: SPECS, tests: TESTS } } }));
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'ledger');
    fs.writeFileSync(path.join(dir, 'e2e', 'cart.spec.ts'), 'y');
    const echo = ['node', '-e', 'process.stdout.write("ARGS" + JSON.stringify(process.argv.slice(1)))'];
    write(dir, '.git/rec.txt', 'base: HEAD\nreview: ok\nscope: e2e/log*.spec.ts # D-1\n');
    const r = run(dir, 'run-selected-specs.mjs', '.git/rec.txt', '--', ...echo);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /ARGS\["e2e\/login\.spec\.ts"\]$/m);
    assert.match(r.stdout, /^ {2}e2e\/cart\.spec\.ts # owner decision D-1$/m);
    write(dir, '.git/rec2.txt', 'base: HEAD\nreview: ok\nscope: e2e/log*.spec.ts # D-2\n');
    const bad = run(dir, 'run-selected-specs.mjs', '.git/rec2.txt', '--', ...echo);
    assert.strictEqual(bad.status, 2);
    assert.match(bad.stderr, /scope decision D-2 is not an active owner decision in the ledger/);
    assert.doesNotMatch(bad.stdout, /ARGS/);
    write(dir, '.git/rec3.txt', 'base: HEAD\nreview: ok\nscope: e2e/log*.spec.ts # D-3\n');
    assert.match(run(dir, 'run-selected-specs.mjs', '.git/rec3.txt', '--', ...echo).stdout, /ARGS\["e2e\/login\.spec\.ts"\]$/m, 'a source starting with project.owner_title is the owner');
  });

  test('run-selected-specs with nothing selected starts no UI command and exits 0', () => {
    const dir = repo();
    write(dir, '.planning/config.json', JSON.stringify({ stack: { affected: { specs: { ...SPECS, always_run: [] } } } }));
    gitIn(dir, 'commit', '-q', '-am', 'no always-run');
    write(dir, '.git/rec.txt', 'base: HEAD\nreview: ok\n');
    const echo = ['node', '-e', 'process.stdout.write("ARGS" + JSON.stringify(process.argv.slice(1)))'];
    const r = run(dir, 'run-selected-specs.mjs', '.git/rec.txt', '--', ...echo);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /no spec selected: the UI command is not started/);
    assert.doesNotMatch(r.stdout, /ARGS/);
  });

  test('the base argument is required', () => {
    const r = run(repo(), 'affected-tests.mjs');
    assert.strictEqual(r.status, 2);
    assert.strictEqual(r.stdout, '');
  });

  test('a committed branch change is seen through the merge-base, and an unknown base exits 2', () => {
    const dir = repo();
    gitIn(dir, 'branch', 'base0');
    write(dir, 'src/wallet.ts');
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'feature');
    const r = run(dir, 'affected-tests.mjs', 'base0');
    assert.strictEqual(JSON.parse(r.stdout).full, true);
    assert.strictEqual(run(dir, 'affected-tests.mjs', 'no-such-ref').status, 2);
  });

  test('a package.json change confined to devDependencies is no fallback path unless a candidate imports the package; dependencies, overrides and other keys are', () => {
    const dir = repo();
    const pkg = { name: 'x', scripts: { a: 'a' }, dependencies: { ws: '8.0.0' }, devDependencies: { lint: '1.0.0', '@t/runner': '1.0.0' } };
    write(dir, 'package.json', JSON.stringify(pkg));
    write(dir, 'tests/unit/a.test.ts', "import { test } from '@t/runner/core';");
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'pkg');
    const fullAfter = (next) => {
      write(dir, 'package.json', JSON.stringify({ ...pkg, ...next }));
      return JSON.parse(run(dir, 'affected-tests.mjs', 'HEAD').stdout).full;
    };
    assert.strictEqual(fullAfter({ devDependencies: { lint: '2.0.0', '@t/runner': '1.0.0' } }), false);
    assert.strictEqual(fullAfter({ devDependencies: { lint: '1.0.0', '@t/runner': '2.0.0' } }), true, 'a package a candidate imports');
    assert.strictEqual(fullAfter({ dependencies: { ws: '8.23.0' } }), true);
    assert.strictEqual(fullAfter({ overrides: { ws: '8.23.0' } }), true);
    assert.strictEqual(fullAfter({ scripts: { a: 'b' } }), true);
  });

  test('a renamed file counts both its old and new path as changed', () => {
    const dir = repo();
    gitIn(dir, 'mv', 'tests/unit/a.test.ts', 'tests/unit/b.test.ts');
    const r = run(dir, 'affected-tests.mjs', 'HEAD');
    assert.strictEqual(r.status, 0);
    // the old path is a missing test file: with no group or bucket to widen to, the whole suite (missing.mjs), the old path named
    assert.deepStrictEqual(filesOf(r), ['tests/db/cycle.test.ts', 'tests/scan-sources.test.ts', 'tests/unit/b.test.ts', 'tests/unit/scan-b.test.ts']);
    assert.match(JSON.parse(r.stdout).reason, /tests\/unit\/a\.test\.ts/);
    fs.mkdirSync(path.join(dir, 'src'));
    gitIn(dir, 'mv', 'tests/unit/scan-b.test.ts', 'src/c.ts');
    assert.strictEqual(JSON.parse(run(dir, 'affected-tests.mjs', 'HEAD').stdout).full, true);
  });

  test('non-ASCII and spaced paths arrive unquoted', () => {
    const dir = repo();
    write(dir, 'tests/unit/é.test.ts');
    write(dir, 'tests/unit/a b.test.ts');
    assert.deepStrictEqual(filesOf(run(dir, 'affected-tests.mjs', 'HEAD')),
      ['tests/scan-sources.test.ts', 'tests/unit/a b.test.ts', 'tests/unit/é.test.ts']);
  });

  test('an option-shaped base exits 2 and creates nothing', () => {
    const dir = repo();
    const target = path.join(dir, 'pwned.txt');
    const r = run(dir, 'affected-tests.mjs', `--output=${target}`);
    assert.strictEqual(r.status, 2);
    assert.strictEqual(fs.existsSync(target), false);
  });

  test('the config is found from a subdirectory', () => {
    const dir = repo();
    fs.mkdirSync(path.join(dir, 'sub'));
    assert.strictEqual(run(path.join(dir, 'sub'), 'affected-tests.mjs', 'HEAD').status, 0);
  });

  test('an always_run entry that is absolute, climbs out, or names no known file exits 2', () => {
    for (const bad of ['/etc/passwd', '../x.test.ts', 'tests/missing.test.ts']) {
      const dir = repo();
      fs.writeFileSync(path.join(dir, '.planning', 'config.json'),
        JSON.stringify({ stack: { affected: { tests: { ...TESTS, always_run: [bad] } } } }));
      assert.strictEqual(run(dir, 'affected-tests.mjs', 'HEAD').status, 2, bad);
    }
  });

  test('an always_run glob without groups prints the files it matches, never the pattern', () => {
    const dir = repo();
    fs.writeFileSync(path.join(dir, '.planning', 'config.json'),
      JSON.stringify({ stack: { affected: { tests: { ...TESTS, always_run: ['tests/unit/*.test.ts'] } } } }));
    fs.mkdirSync(path.join(dir, 'db', 'migrations'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'db', 'migrations', '1.sql'), 'x');
    const r = run(dir, 'affected-tests.mjs', 'HEAD');
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).files, ['tests/db/cycle.test.ts', 'tests/unit/a.test.ts', 'tests/unit/scan-b.test.ts']);
  });

  test('absent selector config exits 2 with a message and no stdout', () => {
    const dir = repo();
    fs.writeFileSync(path.join(dir, '.planning', 'config.json'), '{"stack":{}}');
    const r = run(dir, 'affected-tests.mjs', 'HEAD');
    assert.strictEqual(r.status, 2);
    assert.strictEqual(r.stdout, '');
    assert.match(r.stderr, /stack\.affected\.tests is not configured/);
  });
});

describe('stack.affected profile shape', () => {
  const keys = require('./project-profile-keys.js');
  const check = keys.NEW_SHAPE_CHECKS.find(([k]) => k === 'stack.affected');

  test('is registered, accepts a valid block and reports a malformed selector as an error', () => {
    assert.ok(check, 'stack.affected has a shape check');
    assert.ok(keys.NEW_STACK_KEYS.includes('affected'));
    assert.deepStrictEqual(check[1]('stack.affected', { specs: SPECS, tests: TESTS }), []);
    const bad = check[1]('stack.affected', { tests: { file_pattern: '(', map: 'bad' } });
    assert.ok(bad.length > 0);
    assert.match(bad[0].key, /stack\.affected\.tests/);
  });
});

describe('selection defects: ignore, harness_text and type-only imports', () => {
  const BASE = {
    file_pattern: '^e2e/.*\\.spec\\.ts$',
    always_run: ['e2e/smoke.spec.ts'],
    ignore: ['^src/gen/'],
    derive: { sources: '^(src|e2e)/', routes: '^src/pages/(.+?)\\.astro$', aliases: { '@/': 'src/' }, harness_text: ['^e2e/registry\\.ts$'] },
  };
  const FILES = {
    'src/pages/admin/staff.astro': 'import { grid } from "@/lib/grid";',
    'src/lib/grid.ts': 'import type { Row } from "./row"; export const grid = 1;',
    'src/lib/row.ts': 'export type Row = string;',
    'src/gen/types.ts': 'export const t = 1;',
    'e2e/staff.spec.ts': 'test("s", () => go("/admin/staff"));',
    'e2e/other.spec.ts': 'import "./registry"; import "../src/gen/types";',
    'e2e/typed.spec.ts': 'import type { Row } from "../src/lib/row";',
    'e2e/valued.spec.ts': 'import { Row } from "../src/lib/row";',
    'e2e/registry.ts': 'export const PAGES = ["/admin/staff"];',
    'e2e/smoke.spec.ts': 'x',
  };
  const run = async (changed, raw = BASE) => select(raw, Object.keys(FILES), changed, new Map(Object.entries(FILES)));

  test('an ignored changed path selects nothing through its importers', async () => {
    assert.deepStrictEqual((await run(['src/gen/types.ts'])).files, ['e2e/smoke.spec.ts']);
  });

  test('a harness_text file naming a route does not select its importers; without it the importer is selected', async () => {
    assert.deepStrictEqual((await run(['src/lib/grid.ts'])).files, ['e2e/smoke.spec.ts', 'e2e/staff.spec.ts']);
    const plain = { ...BASE, derive: { ...BASE.derive, harness_text: [] } };
    assert.deepStrictEqual((await run(['src/lib/grid.ts'], plain)).files, ['e2e/other.spec.ts', 'e2e/smoke.spec.ts', 'e2e/staff.spec.ts']);
  });

  test('a type-only import is not an edge; a value import of the same file is', async () => {
    assert.deepStrictEqual((await run(['src/lib/row.ts'])).files, ['e2e/smoke.spec.ts', 'e2e/valued.spec.ts']);
  });
});

describe('type-only changed file', () => {
  test('a source file only ever type-imported selects nothing and does not widen', async () => {
    const files = { 'src/types.d.ts': 'export type T = string;', 'src/a.ts': 'import type { T } from "./types.d.ts";', 'e2e/smoke.spec.ts': 'x' };
    const raw = { file_pattern: '^e2e/.*\\.spec\\.ts$', always_run: ['e2e/smoke.spec.ts'], derive: { sources: '^(src|e2e)/', routes: '^src/pages/(.+?)\\.astro$' } };
    const r = await select(raw, Object.keys(files), ['src/types.d.ts'], new Map(Object.entries(files)));
    assert.deepStrictEqual([r.full, r.files], [false, ['e2e/smoke.spec.ts']]);
  });
});

describe('Dart adapter', () => {
  const FILES = {
    'pubspec.yaml': 'name: shop\ndependencies:\n  flutter:\n    sdk: flutter\ndev_dependencies:\n  mockito: ^5.0.0\n',
    'lib/app/router.dart': "import 'package:shop/cart/cart_page.dart';\nfinal r = [GoRoute(path: '/cart', builder: (_, __) => CartPage())];",
    'lib/cart/cart_page.dart': "part 'cart_rows.dart';\nclass CartPage {}",
    'lib/cart/cart_rows.dart': "part of 'cart_page.dart';\nclass Rows {}",
    'lib/theme/colors.dart': 'const c = 1;',
    'integration_test/cart_test.dart': "import 'package:shop/main.dart';\nvoid main() { go('/cart'); }",
    'integration_test/other_test.dart': "import 'package:shop/theme/colors.dart';\nvoid main() { go('/home'); }",
    'lib/main.dart': "import 'app/router.dart';",
  };
  const CONFIG = {
    file_pattern: '^integration_test/.*_test\\.dart$',
    derive: { adapters: ['dart'], sources: '^lib/.*\\.dart$', routes: "GoRoute\\(path:\\s*'([^']+)'", routes_in_text: true },
  };
  const all = Object.keys(FILES);
  const texts = new Map(Object.entries(FILES));

  test('package: imports resolve to lib/, a part file reaches its library, and a route declared in text selects the test naming it', async () => {
    const { importGraph } = await load();
    const { dart } = await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'adapters', 'dart.mjs')).href);
    const packages = dart.context(all, (f) => FILES[f]).packages;
    assert.deepStrictEqual([...packages], [['shop', '']]);
    const deps = importGraph(texts, new Set(all), [], { adapters: [dart], packages });
    assert.deepStrictEqual(deps.get('lib/app/router.dart'), ['lib/cart/cart_page.dart']);
    assert.deepStrictEqual(deps.get('lib/cart/cart_page.dart'), ['lib/cart/cart_rows.dart']);
    const r = await select(CONFIG, all, ['lib/cart/cart_rows.dart'], texts);
    assert.deepStrictEqual(r.files, ['integration_test/cart_test.dart']);
  });

  test('a conditional import gives an edge to every URI', async () => {
    const { importGraph } = await load();
    const { dart } = await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'adapters', 'dart.mjs')).href);
    const t = new Map([['lib/a.dart', "import 'stub.dart' if (dart.library.io) 'io.dart';"], ['lib/stub.dart', ''], ['lib/io.dart', '']]);
    const deps = importGraph(t, new Set(t.keys()), [], { adapters: [dart], packages: new Map() });
    assert.deepStrictEqual([...deps.get('lib/a.dart')].sort(), ['lib/io.dart', 'lib/stub.dart']);
  });

  test('pubspec: a dev_dependencies change is pin-only unless a test imports the package; any other key is not', async () => {
    const { dart } = await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'adapters', 'dart.mjs')).href);
    const pin = dart.manifest.pinOnly;
    const dev = FILES['pubspec.yaml'].replace('^5.0.0', '^5.1.0');
    assert.strictEqual(pin(FILES['pubspec.yaml'], dev, new Set()), true);
    assert.strictEqual(pin(FILES['pubspec.yaml'], dev, new Set(['mockito'])), false);
    assert.strictEqual(pin(FILES['pubspec.yaml'], FILES['pubspec.yaml'].replace('sdk: flutter', 'sdk: other'), new Set()), false);
  });
});

describe('edge kinds, depth cap and hubs', () => {
  const BASE = {
    file_pattern: '^e2e/.*\\.spec\\.ts$',
    derive: { sources: '^(src|e2e)/', routes: '^src/pages/(.+?)\\.astro$' },
  };
  const run = (files, raw, changed) => select(raw, Object.keys(files), changed, new Map(Object.entries(files)));

  test('a test_support change selects only the specs that import it directly', async () => {
    const files = {
      'e2e/helpers/nav.ts': 'export const go = 1;',
      'e2e/helpers/wrap.ts': 'import "./nav";',
      'e2e/a.spec.ts': 'import "./helpers/nav";',
      'e2e/b.spec.ts': 'import "./helpers/wrap";',
    };
    const raw = { ...BASE, derive: { ...BASE.derive, edge_kinds: { test_support: '^e2e/helpers/' } } };
    const kinded = await run(files, raw, ['e2e/helpers/nav.ts']);
    assert.deepStrictEqual(kinded.files, ['e2e/a.spec.ts']);
    assert.deepStrictEqual(kinded.paths, ['e2e/helpers/nav.ts: kind=test_support, edge=import, n=1']);
    assert.deepStrictEqual((await run(files, BASE, ['e2e/helpers/nav.ts'])).files, ['e2e/a.spec.ts', 'e2e/b.spec.ts']);
  });

  test('max_depth cuts the importer walk; a Dart part edge costs no hop', async () => {
    const files = {
      'src/core.ts': 'export const c = 1;',
      'src/mid.ts': 'import "./core";',
      'src/top.ts': 'import "./mid";',
      'e2e/near.spec.ts': 'import "../src/mid";',
      'e2e/deep.spec.ts': 'import "../src/top";',
    };
    const capped = { ...BASE, derive: { ...BASE.derive, max_depth: 2 } };
    assert.deepStrictEqual((await run(files, capped, ['src/core.ts'])).files, ['e2e/near.spec.ts']);
    assert.deepStrictEqual((await run(files, BASE, ['src/core.ts'])).files, ['e2e/deep.spec.ts', 'e2e/near.spec.ts']);
    const dart = { file_pattern: '^t/.*_test\\.dart$', derive: { adapters: ['dart'], sources: '^lib/', routes: '^none$', max_depth: 1 } };
    const dartFiles = {
      'lib/a_part.dart': "part of 'a.dart';",
      'lib/a.dart': "part 'a_part.dart';",
      't/a_test.dart': "import '../lib/a.dart';",
    };
    assert.deepStrictEqual((await run(dartFiles, dart, ['lib/a_part.dart'])).files, ['t/a_test.dart']);
  });

  test('a hub by percent selects its tier plus its direct users; a declared hub does so below the percent', async () => {
    const files = {
      'src/auth.ts': 'export const a = 1;',
      'src/session.ts': 'import "./auth";',
      'src/perm.ts': 'export const p = 1;',
      'e2e/login.spec.ts': 'import "../src/auth";',
      'e2e/cart.spec.ts': 'import "../src/session";',
      'e2e/shop.spec.ts': 'import "../src/session";',
      'e2e/smoke.spec.ts': 'x',
      'e2e/admin.spec.ts': 'import "../src/perm";',
    };
    const raw = {
      ...BASE,
      tiers: { smoke: ['e2e/smoke.spec.ts'], 'perm-smoke': ['e2e/login.spec.ts'] },
      derive: { ...BASE.derive, hub: { max_percent: 25, smoke: 'smoke' }, hubs: [{ match: '^src/perm\\.ts$', smoke: 'perm-smoke' }] },
    };
    const auth = await run(files, raw, ['src/auth.ts']);
    assert.deepStrictEqual(auth.files, ['e2e/login.spec.ts', 'e2e/smoke.spec.ts']);
    assert.deepStrictEqual(auth.hubs, [{ path: 'src/auth.ts', declared: false, percent: 60, tier: 'smoke', selected: 2 }]);
    assert.deepStrictEqual((await run(files, raw, ['src/perm.ts'])).files, ['e2e/admin.spec.ts', 'e2e/login.spec.ts']);
    assert.deepStrictEqual((await run(files, { ...raw, derive: { ...raw.derive, hubs: [] } }, ['src/perm.ts'])).files, ['e2e/admin.spec.ts']);
    assert.deepStrictEqual((await run(files, raw, ['src/auth.ts', 'src/perm.ts'])).files, ['e2e/admin.spec.ts', 'e2e/login.spec.ts', 'e2e/smoke.spec.ts']);
    assert.strictEqual((await selectResult({ ...raw, tiers: { smoke: ['e2e/nope.spec.ts'] }, derive: { ...raw.derive, hubs: [] } }, Object.keys(files), ['src/auth.ts'], new Map(Object.entries(files)))).ok, false);
  });

  test('a migration object named only by test support selects no spec', async () => {
    const files = {
      'db/m1.sql': 'create table app.t (id int);',
      'e2e/helpers/seed.ts': 'insert into app.t values (1);',
      'e2e/a.spec.ts': 'import "./helpers/seed";',
      'src/q.ts': 'select * from app.t;',
      'e2e/b.spec.ts': 'import "../src/q";',
    };
    const raw = { ...BASE, derive: { ...BASE.derive, migrations: { match: '^db/' }, edge_kinds: { test_support: '^e2e/helpers/' } } };
    const { parseSelectorConfig, selectAffected, buildGraph } = await load();
    const config = parseSelectorConfig(raw, 'k').value;
    const texts = new Map(Object.entries(files));
    const graph = { texts, sql: new Map([['db/m1.sql', files['db/m1.sql']]]), ...buildGraph(texts, new Set(Object.keys(files)), []) };
    const r = selectAffected({ changed: ['db/m1.sql'], all: Object.keys(files), config, graph });
    assert.deepStrictEqual(r.value.files, ['e2e/b.spec.ts']);
  });
});

describe('review fixes: barrels, statements, aliases, cuts, ignored candidates, widened budget', () => {
  const BASE = { file_pattern: '^t/.*\\.test\\.ts$', derive: { sources: '^(src|t)/', routes: '^none$' } };
  const run = (files, raw, changed) => select(raw, Object.keys(files), changed, new Map(Object.entries(files)));

  test('a hub keeps the changed file own test that imports it through a barrel, and the record lists what the hub cut', async () => {
    const files = {
      'src/wallet/debit.ts': 'export const debit = 1;',
      'src/wallet/index.ts': "export * from './debit.ts';",
      't/debit.test.ts': "import { debit } from '../src/wallet/index.ts';",
      't/a.test.ts': "import '../src/wallet/other.ts';",
      't/c.test.ts': 'x',
    };
    const raw = { ...BASE, tiers: { smoke: ['t/c.test.ts'] }, derive: { ...BASE.derive, hubs: [{ match: '^src/wallet/debit\\.ts$', smoke: 'smoke' }] } };
    const r = await run(files, raw, ['src/wallet/debit.ts']);
    assert.deepStrictEqual(r.files, ['t/c.test.ts', 't/debit.test.ts']);
    const deep = { ...files, 'src/wallet/mid.ts': "import './debit.ts';", 't/deep.test.ts': "import '../src/wallet/mid.ts';" };
    const cut = await run(deep, raw, ['src/wallet/debit.ts']);
    assert.deepStrictEqual(cut.cuts, [{ path: 'src/wallet/debit.ts', cause: 'hub: direct importers only', files: ['t/deep.test.ts'] }]);
  });

  test('a semicolon-less type alias does not turn the next value re-export into a type-only edge', async () => {
    const files = {
      'src/money.ts': 'export const debit = 1',
      'src/index.ts': "export type Cents = number\nexport { debit } from './money'",
      't/wallet.test.ts': "import { debit } from '../src/index'",
      't/money.test.ts': "import { debit } from '../src/money'",
    };
    assert.deepStrictEqual((await run(files, BASE, ['src/money.ts'])).files, ['t/money.test.ts', 't/wallet.test.ts']);
  });

  test('an import-map alias resolves on its longest prefix whatever the order', async () => {
    const files = {
      'src/infra/index.ts': 'export const db = 1;',
      'src/infra/testing/index.ts': 'export const fake = 1;',
      't/a.test.ts': "import { fake } from '@igaming/infrastructure/testing';",
      't/b.test.ts': "import { fake } from '../src/infra/testing/index.ts';",
    };
    const raw = { ...BASE, derive: { ...BASE.derive, aliases: { '@igaming/infrastructure': 'src/infra/index.ts', '@igaming/infrastructure/testing': 'src/infra/testing/index.ts' } } };
    assert.deepStrictEqual((await run(files, raw, ['src/infra/testing/index.ts'])).files, ['t/a.test.ts', 't/b.test.ts']);
  });

  test('a changed test matching ignore still selects itself', async () => {
    const files = { 'src/a.ts': 'export const a = 1;', 't/legacy/a.test.ts': "import '../../src/a.ts';" };
    assert.deepStrictEqual((await run(files, { ...BASE, ignore: ['^t/legacy/'] }, ['t/legacy/a.test.ts'])).files, ['t/legacy/a.test.ts']);
  });

  test('a selection widened by one harness path needs one keep line naming it, not one per spec', async () => {
    const { checkBudget } = await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'budget.mjs')).href);
    const candidates = Array.from({ length: 40 }, (_, i) => `e2e/s${i}.spec.ts`);
    const input = { run: candidates, candidates, budget: { maxFiles: 15, maxPercent: 15 }, changed: ['playwright.config.ts'], scoped: false, widenedBy: ['playwright.config.ts'] };
    const refused = checkBudget({ ...input, keeps: [] });
    assert.strictEqual(refused.ok, false);
    assert.match(refused.error, /playwright\.config\.ts widens the run; add one line "keep: <a run spec> # <path>/);
    const kept = checkBudget({ ...input, keeps: [{ file: 'e2e/s0.spec.ts', path: 'playwright.config.ts', behaviour: 'config' }] });
    assert.strictEqual(kept.ok, true);
  });
});

describe('final review fixes: every widening path, budget-only explain, config digest', () => {
  test('a run widened by two harness paths needs a keep line for each', async () => {
    const { checkBudget } = await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'budget.mjs')).href);
    const candidates = Array.from({ length: 40 }, (_, i) => `e2e/s${i}.spec.ts`);
    const paths = ['playwright.config.ts', 'e2e/global-setup.ts'];
    const input = { run: candidates, candidates, budget: { maxFiles: 15, maxPercent: 15 }, changed: paths, scoped: false, widenedBy: paths };
    const keep = (p) => ({ file: 'e2e/s0.spec.ts', path: p, behaviour: 'harness' });
    const one = checkBudget({ ...input, keeps: [keep(paths[0])] });
    assert.strictEqual(one.ok, false);
    assert.match(one.error, /e2e\/global-setup\.ts/);
    assert.strictEqual(checkBudget({ ...input, keeps: paths.map(keep) }).ok, true);
  });

  test('selection names every path that widens it', async () => {
    const { selectAffected, parseSelectorConfig } = await load();
    const raw = { file_pattern: '^e2e/.*\\.spec\\.ts$', fallback: ['^playwright\\.config\\.ts$', '^e2e/global-setup\\.ts$'], bucket_files: { all: '^e2e/' }, budget: {} };
    const config = parseSelectorConfig(raw, 'k');
    assert.strictEqual(config.ok, true, config.error);
    const r = selectAffected({ changed: ['playwright.config.ts', 'e2e/global-setup.ts'], all: ['e2e/a.spec.ts', 'playwright.config.ts', 'e2e/global-setup.ts'], config: config.value });
    assert.deepStrictEqual([...r.value.widenedBy].sort(), ['e2e/global-setup.ts', 'playwright.config.ts']);
  });

  test('a budget-only profile still reports paths, hubs and cuts', async () => {
    const { selectAffected, parseSelectorConfig } = await load();
    const config = parseSelectorConfig({ file_pattern: '^t/.*\\.spec\\.ts$', map: [{ match: '^src/', files: ['t/a.spec.ts'] }], budget: {} }, 'k');
    const r = selectAffected({ changed: ['src/x.ts'], all: ['t/a.spec.ts', 'src/x.ts'], config: config.value });
    assert.deepStrictEqual([r.value.paths, r.value.hubs, r.value.cuts].map(Array.isArray), [true, true, true]);
  });

  test('the config digest does not change with JSON key order', async () => {
    const { configDigest } = await load();
    assert.strictEqual(configDigest({ a: 1, b: { c: 2, d: [1, { x: 1, y: 2 }] } }), configDigest({ b: { d: [1, { y: 2, x: 1 }], c: 2 }, a: 1 }));
  });

  test('an empty widenedBy list does not pass an over-budget run', async () => {
    const { checkBudget } = await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'budget.mjs')).href);
    const candidates = Array.from({ length: 40 }, (_, i) => `e2e/s${i}.spec.ts`);
    const r = checkBudget({ run: candidates, candidates, budget: { maxFiles: 15, maxPercent: 15 }, changed: ['a'], scoped: false, widenedBy: [], keeps: [] });
    assert.strictEqual(r.ok, false);
  });

  test('the config digest follows the selector config and is a hex sha256', async () => {
    const { configDigest } = await load();
    const a = configDigest({ file_pattern: 'a' });
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.notStrictEqual(a, configDigest({ file_pattern: 'b' }));
  });
});

describe('delta review fixes: command path, type-only runtime files, Dart split imports, cut volume', () => {
  const gitIn = (dir, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
  const fixture = (derive, base, edit, extra = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aff-delta-'));
    gitIn(dir, 'init', '-q');
    const tests = { file_pattern: '^t/.*\\.test\\.ts$', derive: { sources: '^(src|t)/', routes: '^none$', ...derive }, ...extra };
    const put = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    put('.planning/config.json', JSON.stringify({ stack: { affected: { tests } } }));
    Object.entries(base).forEach(([f, t]) => put(f, t));
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'base');
    Object.entries(edit).forEach(([f, t]) => put(f, t));
    return JSON.parse(spawnSync('node', [path.join(SCRIPTS, 'affected-tests.mjs'), 'HEAD'], { cwd: dir, encoding: 'utf8' }).stdout);
  };

  test('through the command: a hub keeps the own test that imports it through a barrel', () => {
    const base = {
      'src/wallet/debit.ts': 'export const debit = 1;',
      'src/wallet/index.ts': "export * from './debit.ts';",
      't/debit.test.ts': "import { debit } from '../src/wallet/index.ts';",
      't/c.test.ts': 'x',
    };
    const out = fixture({ hubs: [{ match: '^src/wallet/debit\\.ts$', smoke: 'smoke' }] }, base,
      { 'src/wallet/debit.ts': 'export const debit = 2;' }, { tiers: { smoke: ['t/c.test.ts'] } });
    assert.deepStrictEqual(out.files, ['t/c.test.ts', 't/debit.test.ts']);
  });

  test('a runtime file whose only importers use import type stays unmapped (full: true); a .d.ts file selects nothing', () => {
    const importer = { 't/h.test.ts': "import type { H } from '../src/handler.ts';" };
    const runtime = fixture({}, { ...importer, 'src/handler.ts': 'export type H = string;\nexport const handler = () => 1;' }, { 'src/handler.ts': 'export type H = string;\nexport const handler = () => 2;' });
    assert.strictEqual(runtime.full, true);
    const dts = { 't/h.test.ts': "import type { H } from '../src/handler.d.ts';" };
    const types = fixture({}, { ...dts, 'src/handler.d.ts': 'export type H = string;' }, { 'src/handler.d.ts': 'export type H = number;' });
    assert.strictEqual(types.full, false);
    assert.deepStrictEqual(types.files, []);
  });

  test('a type-only imported file with any runtime statement stays unmapped (full: true), whatever its shape', () => {
    const importer = { 't/h.test.ts': "import type { H } from '../src/handler.ts';" };
    const runtimeBodies = {
      'one-liner': ['export type H = () => void; export const handler = () => { debit(); };', 'export type H = () => void; export const handler = () => { debit2(); };'],
      'Deno.serve': ['export type H = string;\nDeno.serve(handler);', 'export type H = string;\nDeno.serve(handler2);'],
      barrel: ["export * from './impl.ts';", "export * from './impl2.ts';"],
      iife: ['export type H = string;\n(() => { boot(); })();', 'export type H = string;\n(() => { boot2(); })();'],
      'top-level await': ['export type H = string;\nawait bootstrap();', 'export type H = string;\nawait bootstrap2();'],
      'brace in string': ['export type H = "{";\nDeno.serve(handler);', 'export type H = "{";\nDeno.serve(handler2);'],
    };
    Object.entries(runtimeBodies).forEach(([name, [before, after]]) => {
      const out = fixture({}, { ...importer, 'src/handler.ts': before }, { 'src/handler.ts': after });
      assert.strictEqual(out.full, true, name);
    });
  });

  test('through the command: an ignored path with its own map entry selects the mapped test; an ignored path without one selects nothing', () => {
    const base = { '.planning/STATE.md': 'a', '.planning/ROADMAP.md': 'a', 't/state.test.ts': 'x', 't/other.test.ts': 'x' };
    const extra = { ignore: ['^\\.planning/'], map: [{ match: '^\\.planning/STATE\\.md$', files: ['t/state.test.ts'] }] };
    const out = fixture({}, base, { '.planning/STATE.md': 'b', '.planning/ROADMAP.md': 'b' }, extra);
    assert.deepStrictEqual([out.full, out.files], [false, ['t/state.test.ts']]);
  });

  test('only a .d.ts, .d.mts or .d.cts file selects nothing; its text is never read', () => {
    const types = '// c\nexport interface I {\n  a: string;\n}\nexport type U = "a" | "b";\n';
    ['d.ts', 'd.mts', 'd.cts'].forEach((ext) => {
      const importer = { 't/h.test.ts': `import type { I } from '../src/handler.${ext}';` };
      const out = fixture({}, { ...importer, [`src/handler.${ext}`]: types }, { [`src/handler.${ext}`]: `${types}export type Z = 1;` });
      assert.deepStrictEqual([out.full, out.files], [false, []], ext);
    });
  });

  test('every adversarial input of the type-only review is runtime: a type-importable .ts file never selects nothing', async () => {
    const inputs = Object.entries(JSON.parse(fs.readFileSync(path.join(__dirname, 'preset-affected-runtime-inputs.json'), 'utf8')));
    assert.strictEqual(inputs.length, 51);
    const raw = { file_pattern: '^t/.*\\.test\\.ts$', derive: { sources: '^(src|t)/', routes: '^none$' } };
    const rows = await Promise.all(inputs.map(async ([name, text]) => {
      const files = { 'src/h.ts': text, 't/h.test.ts': "import type { R } from '../src/h.ts';" };
      const r = await select(raw, Object.keys(files), ['src/h.ts'], new Map(Object.entries(files)));
      return [name, r.full];
    }));
    assert.deepStrictEqual(rows.filter(([, full]) => full !== true).map(([name]) => name), []);
  });

  test('a 5 MB type-importable file classifies in well under a second', async () => {
    const text = 'export type A = { a: number };\n'.repeat(Math.ceil(5e6 / 31));
    const raw = { file_pattern: '^t/.*\\.test\\.ts$', derive: { sources: '^(src|t)/', routes: '^none$' } };
    const files = { 'src/h.ts': text, 't/h.test.ts': "import type { A } from '../src/h.ts';" };
    const t0 = Date.now();
    const r = await select(raw, Object.keys(files), ['src/h.ts'], new Map(Object.entries(files)));
    assert.strictEqual(r.full, true);
    assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
  });

  test('a Dart conditional import split over lines gives an edge to every URI', async () => {
    const dart = (await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'adapters', 'dart.mjs')).href)).dart;
    const files = new Set(['lib/io.dart', 'lib/stub.dart', 'lib/web.dart']);
    const text = "import 'stub.dart'\n    if (dart.library.io)\n    'io.dart'\n    if (dart.library.html)\n    'web.dart';";
    const to = dart.edges('lib/a.dart', text, { files, packages: new Map() }).map((e) => e.to).sort();
    assert.deepStrictEqual(to, ['lib/io.dart', 'lib/stub.dart', 'lib/web.dart']);
  });

  test('the saved cuts keep a bounded file list per path and the full count', async () => {
    const { capCuts } = await load();
    const cuts = [{ path: 'p', cause: 'c', files: Array.from({ length: 500 }, (_, i) => `t/${i}.test.ts`) }];
    const [one] = capCuts(cuts);
    assert.strictEqual(one.count, 500);
    assert.strictEqual(one.files.length, 20);
  });
});

describe('import aliases read from the project (deno.json, import map, tsconfig, workspaces)', () => {
  const gitIn = (dir, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
  const J = (v) => JSON.stringify(v);
  const imp = (spec) => `import { m } from '${spec}';`;
  const fixture = (base, edit, { derive = {}, withDerive = true } = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aff-alias-'));
    gitIn(dir, 'init', '-q');
    const tests = {
      file_pattern: '^(t|apps/[^/]+/t)/.*\\.test\\.ts$',
      ...(withDerive ? { derive: { sources: '^(src|t|apps|packages)/', routes: '^none$', ...derive } } : {}),
    };
    const put = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    put('.planning/config.json', J({ stack: { affected: { tests } } }));
    Object.entries(base).forEach(([f, t]) => put(f, t));
    gitIn(dir, 'add', '-A');
    gitIn(dir, 'commit', '-q', '-m', 'base');
    Object.entries(edit).forEach(([f, t]) => put(f, t));
    const r = spawnSync('node', [path.join(SCRIPTS, 'affected-tests.mjs'), 'HEAD'], { cwd: dir, encoding: 'utf8' });
    fs.rmSync(dir, { recursive: true, force: true });
    return { out: JSON.parse(r.stdout), err: r.stderr, status: r.status };
  };
  const selected = (r, files) => {
    assert.strictEqual(r.out.full, false, r.out.reason);
    assert.deepStrictEqual(r.out.files, files);
  };

  test('a Deno import map named by deno.json: a prefix entry resolves @scope/pkg, and a scope overrides it for files under it', () => {
    const base = {
      'deno.json': J({ importMap: 'apps/api/import_map.json' }),
      'apps/api/import_map.json': J({ imports: { '@scope/pkg/': '../../src/pkg/' }, scopes: { '../../t/s/': { '@scope/pkg/': '../../src/other/' } } }),
      'src/pkg/mod.ts': 'export const m = 1;',
      'src/other/mod.ts': 'export const m = 1;',
      't/a.test.ts': imp('@scope/pkg/mod.ts'),
      't/s/c.test.ts': imp('@scope/pkg/mod.ts'),
    };
    selected(fixture(base, { 'src/pkg/mod.ts': 'export const m = 2;' }), ['t/a.test.ts']);
    selected(fixture(base, { 'src/other/mod.ts': 'export const m = 2;' }), ['t/s/c.test.ts']);
  });

  test('the longest matching prefix wins', () => {
    const base = {
      'deno.json': J({ imports: { '@s/': './src/a/', '@s/deep/': './src/b/' } }),
      'src/a/deep/m.ts': 'export const m = 1;',
      'src/b/m.ts': 'export const m = 1;',
      't/a.test.ts': imp('@s/deep/m.ts'),
    };
    selected(fixture(base, { 'src/b/m.ts': 'export const m = 2;' }), ['t/a.test.ts']);
  });

  test('the nearest deno.json wins over a root one', () => {
    const base = {
      'deno.json': J({ imports: { '@n/': './src/root/' } }),
      'apps/api/deno.json': J({ imports: { '@n/': '../../src/api/' } }),
      'src/root/m.ts': 'export const m = 1;',
      'src/api/m.ts': 'export const m = 1;',
      'apps/api/t/x.test.ts': imp('@n/m.ts'),
      't/y.test.ts': imp('@n/m.ts'),
    };
    selected(fixture(base, { 'src/api/m.ts': 'export const m = 2;' }), ['apps/api/t/x.test.ts']);
    selected(fixture(base, { 'src/root/m.ts': 'export const m = 2;' }), ['t/y.test.ts']);
  });

  test('tsconfig paths with baseUrl through a commented extends parent', () => {
    const base = {
      'tsconfig.base.json': '// shared\n{ "compilerOptions": { /* c */ "baseUrl": ".", "paths": { "@app/*": ["src/app/*"], }, }, }',
      'tsconfig.json': J({ extends: './tsconfig.base.json' }),
      'src/app/m.ts': 'export const m = 1;',
      't/a.test.ts': imp('@app/m.ts'),
    };
    selected(fixture(base, { 'src/app/m.ts': 'export const m = 2;' }), ['t/a.test.ts']);
  });

  test('package.json workspaces map the package name to its directory', () => {
    const base = {
      'package.json': J({ workspaces: ['packages/*'] }),
      'packages/core/package.json': J({ name: '@w/core' }),
      'packages/core/util.ts': 'export const m = 1;',
      't/a.test.ts': imp('@w/core/util.ts'),
    };
    selected(fixture(base, { 'packages/core/util.ts': 'export const m = 2;' }), ['t/a.test.ts']);
  });

  const igamingShape = () => {
    const targets = {
      '@igaming/domain': 'libs/domain/src/index.ts', '@igaming/application': 'libs/application/src/index.ts',
      '@igaming/infrastructure': 'libs/infrastructure/src/index.ts', '@igaming/rng': 'libs/rng/src/index.ts',
      '@igaming/infrastructure/testing': 'libs/infrastructure/src/testing/index.ts',
      '@igaming/game/pvp-arena': 'libs/application/src/lib/game/pvp-arena.ts', '@igaming/game/blackjack': 'libs/application/src/lib/game/blackjack-game.ts',
      '@igaming/game/volatility-profiles': 'libs/application/src/lib/game/volatility-profiles.ts', '@igaming/game/mini-games': 'libs/application/src/lib/game/mini-games-barrel.ts',
      '@igaming/game/rtp-models': 'libs/application/src/lib/game/rtp-models.ts', '@igaming/game/rtp-ceiling': 'libs/application/src/lib/game/rtp-ceiling.ts',
    };
    const lib = (name) => ({ [`apps/api/libs/${name}/deno.json`]: J({ name: `@igaming/${name}`, exports: './src/index.ts', imports: { '@std/assert': 'jsr:@std/assert@^1' } }) });
    const files = {
      'apps/api/deno.json': J({ workspace: ['./libs/domain', './libs/application', './libs/infrastructure', './libs/rng', './functions', './functions/wallet'] }),
      'apps/api/functions/deno.json': J({ importMap: './import_map.json' }),
      'apps/api/functions/wallet/deno.json': J({ importMap: '../import_map.json' }),
      'apps/api/functions/import_map.json': J({ imports: Object.fromEntries(Object.entries(targets).map(([k, v]) => [k, `../${v}`])) }),
      ...lib('domain'), ...lib('application'), ...lib('infrastructure'), ...lib('rng'),
      ...Object.fromEntries(Object.values(targets).map((t) => [`apps/api/${t}`, 'export const m = 1;'])),
    };
    return { targets, files };
  };

  test('a Deno workspace member inherits the root imports under its own, and members resolve each other by name', () => {
    const { files } = igamingShape();
    const base = {
      ...files,
      'apps/api/deno.json': J({ imports: { '@root/': './shared/' }, workspace: ['./libs/domain', './libs/application', './libs/infrastructure', './libs/rng', './functions/*'] }),
      'apps/api/shared/x.ts': 'export const m = 1;',
      'apps/api/t/a.test.ts': imp('@igaming/domain'),
      'apps/api/t/b.test.ts': imp('@root/x.ts'),
      'apps/api/t/c.test.ts': imp('@igaming/game/pvp-arena'),
    };
    selected(fixture(base, { 'apps/api/libs/domain/src/index.ts': 'export const m = 2;' }, { derive: { sources: '^apps/', routes: '^none$' } }), ['apps/api/t/a.test.ts']);
    selected(fixture(base, { 'apps/api/shared/x.ts': 'export const m = 2;' }, { derive: { sources: '^apps/', routes: '^none$' } }), ['apps/api/t/b.test.ts']);
    selected(fixture(base, { 'apps/api/libs/application/src/lib/game/pvp-arena.ts': 'export const m = 2;' }, { derive: { sources: '^apps/', routes: '^none$' } }), ['apps/api/t/c.test.ts']);
  });

  test('a workspace of the igaming shape gives every file the 11 hand-listed @igaming aliases, the prefix keeping its trailing slash', async () => {
    const { autoAliases } = await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'adapters', 'aliases.mjs')).href);
    const { targets, files } = igamingShape();
    const all = { ...files, 'apps/api/libs/application/src/x.ts': '', 'apps/api/functions/wallet/index.ts': '' };
    const aliases = autoAliases(new Set(Object.keys(all)), (f) => all[f] ?? null, () => {});
    const expected = Object.entries(targets).map(([k, v]) => [k, `apps/api/${v}`]).sort();
    const local = (f) => aliases(f).filter(([k]) => k.startsWith('@igaming/'));
    const uniq = (f) => [...new Map(local(f)).entries()].sort();
    assert.deepStrictEqual(uniq('apps/api/libs/application/src/x.ts'), expected);
    assert.deepStrictEqual(uniq('apps/api/functions/wallet/index.ts'), expected);
    const prefixed = autoAliases(new Set(['deno.json', 'a.ts']), (f) => (f === 'deno.json' ? J({ imports: { '@p/': './src/' } }) : ''), () => {})('a.ts');
    assert.deepStrictEqual(prefixed, [['@p/', 'src/']]);
  });

  test('an invalid deno.json or a missing extends target is one warning line and the old selection', () => {
    const lib = { 'src/pkg/m.ts': 'export const m = 1;', 't/a.test.ts': imp('@x/m.ts') };
    const bad = fixture({ ...lib, 'deno.json': '{bad' }, { 'src/pkg/m.ts': 'export const m = 2;' });
    assert.strictEqual(bad.status, 0, bad.err);
    assert.strictEqual(bad.out.full, true);
    assert.deepStrictEqual(bad.err.split('\n').filter((l) => /deno\.json/.test(l)).length, 1, bad.err);
    const ext = fixture({ ...lib, 'tsconfig.json': J({ extends: './nope.json' }) }, { 'src/pkg/m.ts': 'export const m = 2;' });
    assert.strictEqual(ext.status, 0, ext.err);
    assert.strictEqual(ext.out.full, true);
    assert.strictEqual(ext.err.split('\n').filter((l) => /tsconfig\.json/.test(l)).length, 1, ext.err);
  });

  test('the workspace part of a member\'s aliases is built once per run, not once per importing file or specifier', async () => {
    const { autoAliases } = await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'adapters', 'aliases.mjs')).href);
    const { files } = igamingShape();
    const all = { ...files, 'apps/api/libs/application/src/x.ts': '', 'apps/api/libs/application/src/y.ts': '' };
    const aliases = autoAliases(new Set(Object.keys(all)), (f) => all[f] ?? null, () => {});
    const entryOf = (file) => aliases(file).find(([k]) => k.startsWith('@igaming/domain'));
    assert.ok(entryOf('apps/api/libs/application/src/x.ts'));
    assert.strictEqual(entryOf('apps/api/libs/application/src/x.ts'), entryOf('apps/api/libs/application/src/y.ts'));
    assert.strictEqual(aliases('apps/api/libs/application/src/x.ts'), aliases('apps/api/libs/application/src/x.ts'));
  });

  test('derive.aliases in the selector config wins over an auto-read entry for the same prefix', () => {
    const base = {
      'deno.json': J({ imports: { '@e/': './src/auto/', '@f/': './src/auto/' } }),
      't/b.test.ts': imp('@f/m.ts'),
      'src/auto/m.ts': 'export const m = 1;',
      'src/explicit/m.ts': 'export const m = 1;',
      't/a.test.ts': imp('@e/m.ts'),
    };
    const derive = { aliases: { '@e/': 'src/explicit/' } };
    selected(fixture(base, { 'src/explicit/m.ts': 'export const m = 2;' }, { derive }), ['t/a.test.ts']);
    selected(fixture(base, { 'src/auto/m.ts': 'export const m = 2;' }, { derive }), ['t/b.test.ts']);
  });

  test('without a derive key an alias is not read: the change stays unmapped (full: true)', () => {
    const base = {
      'deno.json': J({ imports: { '@s/': './src/a/' } }),
      'src/a/m.ts': 'export const m = 1;',
      't/a.test.ts': imp('@s/m.ts'),
    };
    const r = fixture(base, { 'src/a/m.ts': 'export const m = 2;' }, { withDerive: false });
    assert.strictEqual(r.out.full, true);
    assert.strictEqual(r.err, '');
  });

  test('a deno.json with a byte order mark is read; a scope naming one file applies to that file only', () => {
    const base = {
      'deno.json': '\uFEFF' + J({ imports: { '@s/': './src/a/' }, scopes: { './t/one.test.ts': { '@s/': './src/b/' } } }),
      'src/a/m.ts': 'export const m = 1;',
      'src/b/m.ts': 'export const m = 1;',
      't/one.test.ts': imp('@s/m.ts'),
      't/two.test.ts': imp('@s/m.ts'),
    };
    selected(fixture(base, { 'src/a/m.ts': 'export const m = 2;' }), ['t/two.test.ts']);
    selected(fixture(base, { 'src/b/m.ts': 'export const m = 2;' }), ['t/one.test.ts']);
  });

  test('an extends cycle is one warning, and an unterminated block comment is invalid in linear time', async () => {
    const { autoAliases, parseJsonc } = await import(pathToFileURL(path.join(SCRIPTS, 'lib', 'adapters', 'aliases.mjs')).href);
    const all = { 'tsconfig.json': J({ extends: './b.json' }), 'b.json': J({ extends: './tsconfig.json' }), 'a.ts': '', 'c.ts': '' };
    const warnings = [];
    const aliases = autoAliases(new Set(Object.keys(all)), (f) => all[f] ?? null, (line) => warnings.push(line));
    aliases('a.ts');
    aliases('c.ts');
    assert.deepStrictEqual(warnings.filter((w) => /cycle/.test(w)).length, 1, warnings.join('\n'));
    const started = Date.now();
    assert.strictEqual(parseJsonc('/*'.repeat(200000)).ok, false);
    assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
    assert.deepStrictEqual(parseJsonc('{ "a": "/* x */ // y", /* c */ "b": [1,], // d\n}').value, { a: '/* x */ // y', b: [1] });
  });
});
