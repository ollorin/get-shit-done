'use strict';

// N+4: the endpoint, path and sql edge kinds and the integration kind (no hub or depth cap), through the real affected-tests.mjs.

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const { repo, write, selected, cleanup } = require('./preset-affected-fixture.js');

const BASE = {
  kind: 'integration',
  file_pattern: '^tests/.*\\.test\\.ts$',
  ignore: ['^docs/'],
  derive: {
    sources: '^(src|functions|tests|migrations)/.*\\.ts$',
    routes: '^pages/([a-z]+)/index\\.ts$',
    edge_kinds: { test_support: '^tests/helpers/', endpoint: { match: '^functions/([a-z-]+)/' }, path: {}, sql: true },
    migrations: { match: '^migrations/.*\\.sql$' },
  },
};
const cfg = (patch = {}) => ({ ...BASE, ...patch });

describe('endpoint edge kind', () => {
  afterEach(cleanup);
  const FILES = {
    'functions/wallet/index.ts': 'export const a = 1;',
    'functions/games/index.ts': 'export const b = 1;',
    'tests/wallet.test.ts': 'await fetch(`${BASE}/functions/v1/wallet`);',
    'tests/games.test.ts': 'await fetch(`${BASE}/functions/v1/games`);',
    'tests/other.test.ts': 'await fetch(`${BASE}/functions/v1/wallet-extra`);',
    'tests/helpers/client.ts': 'export const url = "/games";',
    'tests/via-helper.test.ts': 'import { url } from "./helpers/client.ts";',
  };

  test('a changed function directory selects the tests that name it as a path, not a longer name, and not another function', () => {
    const dir = repo(cfg(), FILES);
    write(dir, 'functions/wallet/index.ts', 'export const a = 2;');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([r.full, r.files], [false, ['tests/wallet.test.ts']]);
  });

  test('a helper the test imports (a test_support file) counts as the test side; a custom pattern is configurable', () => {
    const dir = repo(cfg(), FILES);
    write(dir, 'functions/games/index.ts', 'export const b = 2;');
    assert.deepStrictEqual(selected(dir).files, ['tests/games.test.ts', 'tests/via-helper.test.ts']);
    const custom = repo(cfg({ derive: { ...BASE.derive, edge_kinds: { ...BASE.derive.edge_kinds, endpoint: { match: '^functions/([a-z-]+)/', patterns: ['runMatrix\\("{name}"\\)'] } } } }),
      { ...FILES, 'tests/matrix.test.ts': 'runMatrix("wallet");' });
    write(custom, 'functions/wallet/index.ts', 'export const a = 2;');
    assert.deepStrictEqual(selected(custom).files, ['tests/matrix.test.ts']);
  });
});

describe('path edge kind', () => {
  afterEach(cleanup);
  const FILES = {
    'tests/read.test.ts': 'readFileSync("../src/data.json");',
    'tests/scan.test.ts': 'readdirSync("../fixtures");',
    'tests/named.test.ts': 'const d = "../fixtures"; load(d, "b.json");',
    'tests/idle.test.ts': 'export {};',
    'src/data.json': '{}',
    'fixtures/a.json': '{}',
    'fixtures/b.json': '{}',
  };

  test('a changed file a test reads by a path literal selects that test, not full', () => {
    const dir = repo(cfg(), FILES);
    write(dir, 'src/data.json', '{"a":1}');
    const r = selected(dir);
    assert.deepStrictEqual([r.status, r.full, r.files], [0, false, ['tests/read.test.ts']]);
  });

  test('a directory literal reaches every file of the directory only for a test that lists directories; otherwise the files it names by bare name', () => {
    const dir = repo(cfg(), FILES);
    write(dir, 'fixtures/a.json', '{"a":1}');
    assert.deepStrictEqual(selected(dir).files, ['tests/scan.test.ts']);
    write(dir, 'fixtures/b.json', '{"b":1}');
    assert.deepStrictEqual(selected(dir).files, ['tests/named.test.ts', 'tests/scan.test.ts']);
  });
});

describe('sql edge kind', () => {
  afterEach(cleanup);
  const FILES = {
    'migrations/001.sql': 'create function post_entry() returns void as $f$ begin insert into ledger values (1); end $f$ language plpgsql;',
    'migrations/002.sql': 'select 1;',
    'src/handler.ts': 'export const h = (db) => db.rpc("apply_bonus");',
    'src/types.ts': 'export type Db = { apply_bonus: number };\nexport interface Rpc {\n  apply_bonus: string;\n}',
    'tests/handler.test.ts': 'import { h } from "../src/handler.ts";',
    'tests/types.test.ts': 'import type { Db } from "../src/types.ts";\nimport { x } from "../src/types.ts";',
    'tests/bonus.test.ts': 'await rpc("apply_bonus");',
    'tests/post.test.ts': 'await rpc("post_entry");',
    'tests/idle.test.ts': 'export {};',
  };

  test('an unqualified function name selects the tests naming it and the importers of a handler naming it in a string, not a type declaration', () => {
    const dir = repo(cfg(), FILES);
    write(dir, 'migrations/003.sql', 'create or replace function apply_bonus() returns void as $f$ begin null; end $f$ language plpgsql;');
    const r = selected(dir);
    assert.deepStrictEqual([r.status, r.full, r.files], [0, false, ['tests/bonus.test.ts', 'tests/handler.test.ts']]);
  });

  test('a trigger selects the tests naming a function that writes the table; a cascading foreign key selects the writers of the parent', () => {
    const trigger = repo(cfg(), FILES);
    write(trigger, 'migrations/003.sql', 'create trigger t_audit after insert on ledger for each row execute function audit_fn();');
    assert.deepStrictEqual(selected(trigger).files, ['tests/post.test.ts']);
    const fk = repo(cfg(), { ...FILES, 'migrations/001.sql': 'create function post_entry() returns void as $f$ begin insert into parent values (1); end $f$ language plpgsql;' });
    write(fk, 'migrations/003.sql', 'create table child (id int, p int references parent(id) on delete cascade);');
    assert.deepStrictEqual(selected(fk).files, ['tests/post.test.ts']);
  });

  test('a statement the parser cannot place (default privileges, grant on all in schema) is wide: full, naming the migration', () => {
    const dir = repo(cfg(), FILES);
    write(dir, 'migrations/003.sql', 'grant select on all tables in schema public to reader;');
    const r = selected(dir);
    assert.deepStrictEqual([r.status, r.full], [0, true]);
    assert.match(r.reason, /migrations\/003\.sql/);
  });
  test('a grant on a schema beside a placeable statement is still wide (the wide-statement rule, not the object pattern, decides)', () => {
    const dir = repo(cfg(), FILES);
    write(dir, 'migrations/003.sql', 'create or replace function apply_bonus() returns void as $f$ begin null; end $f$ language plpgsql;\nrevoke usage on schema public from reader;');
    const r = selected(dir);
    assert.deepStrictEqual([r.status, r.full], [0, true]);
    assert.match(r.reason, /unmapped path migrations\/003\.sql/);
  });
  test('under the integration kind a helper (test_support) naming a changed object selects the tests importing it', () => {
    const dir = repo(cfg(), { ...FILES, 'tests/helpers/db.ts': 'export const seed = () => rpc("apply_bonus");', 'tests/uses-helper.test.ts': 'import { seed } from "./helpers/db.ts";' });
    write(dir, 'migrations/003.sql', 'create or replace function apply_bonus() returns void as $f$ begin null; end $f$ language plpgsql;');
    assert.deepStrictEqual(selected(dir).files, ['tests/bonus.test.ts', 'tests/handler.test.ts', 'tests/uses-helper.test.ts']);
  });
});

describe('integration kind: no hub, depth or test_support cap', () => {
  afterEach(cleanup);
  const FILES = {
    'src/hub.ts': 'export const h = 1;',
    'src/mid.ts': 'import { h } from "./hub.ts";',
    'tests/a.test.ts': 'import { h } from "../src/hub.ts";',
    'tests/b.test.ts': 'import "../src/mid.ts";',
    'tests/c.test.ts': 'import "../src/mid.ts";',
    'tests/smoke.test.ts': 'export {};',
  };
  const capped = { max_depth: 1, hubs: [{ match: '^src/hub\\.ts$', smoke: 'smoke' }] };

  test('a declared hub and max_depth cap a unit selection but never an integration one', () => {
    const tiers = { smoke: ['tests/smoke.test.ts'] };
    const unit = repo({ ...cfg({ tiers }), kind: undefined, derive: { ...BASE.derive, ...capped } }, FILES);
    write(unit, 'src/hub.ts', 'export const h = 2;');
    assert.deepStrictEqual(selected(unit).files, ['tests/a.test.ts', 'tests/smoke.test.ts']);
    const integration = repo(cfg({ tiers, derive: { ...BASE.derive, ...capped } }), FILES);
    write(integration, 'src/hub.ts', 'export const h = 2;');
    assert.deepStrictEqual(selected(integration).files, ['tests/a.test.ts', 'tests/b.test.ts', 'tests/c.test.ts']);
  });
});

describe('integration with partial bucket_files', () => {
  afterEach(cleanup);
  const PARTIAL = cfg({ bucket_files: { a: '^tests/a/' }, fallback: ['^harness/'], map: [{ match: '^src/', buckets: ['a'] }] });
  const FILES = {
    'harness/setup.ts': 'export const s = 1;',
    'src/x.ts': 'export const x = 1;',
    'tests/a/x.test.ts': 'import "../../src/x.ts";',
    'tests/other.test.ts': 'export {};',
    'migrations/001.sql': 'create table public.t (id int);',
  };

  test('a harness change takes the whole suite, including a test in no bucket', () => {
    const dir = repo(PARTIAL, FILES);
    write(dir, 'harness/setup.ts', 'export const s = 2;');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([r.full, r.wholeSuite, r.files], [true, true, ['tests/a/x.test.ts', 'tests/other.test.ts']]);
  });

  test('a wide migration statement takes the whole suite, including a test in no bucket', () => {
    const dir = repo(PARTIAL, FILES);
    write(dir, 'migrations/001.sql', 'do $$ begin null; end $$;');
    assert.deepStrictEqual(selected(dir).files, ['tests/a/x.test.ts', 'tests/other.test.ts']);
  });

  test('a migration object no derive.migrations.objects rule names (every bucket) takes the whole suite', () => {
    const dir = repo(PARTIAL, FILES);
    write(dir, 'migrations/001.sql', 'create table public.t (id int, n int);');
    assert.deepStrictEqual(selected(dir).files, ['tests/a/x.test.ts', 'tests/other.test.ts']);
  });

  test('control: a change that widens nothing keeps its own selection', () => {
    const dir = repo(PARTIAL, FILES);
    write(dir, 'src/x.ts', 'export const x = 2;');
    assert.deepStrictEqual(selected(dir).files, ['tests/a/x.test.ts']);
  });
});
