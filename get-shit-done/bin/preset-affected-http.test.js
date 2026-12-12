'use strict';

// N+4: the http edge kind (function A calls function B by URL: a change to B reaches A's tests), through the real affected-tests.mjs.

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const { repo, write, select, selected, cleanup } = require('./preset-affected-fixture.js');

const FILES = {
  'functions/a/index.ts': 'await fetch(`${BASE}/functions/v1/b/run`);',
  'functions/b/index.ts': 'export const b = 1;',
  'functions/c/index.ts': 'export const c = 1;',
  'functions/d/index.ts': 'await fetch(`${BASE}/functions/v1/a`);',
  'tests/a.test.ts': 'await fetch(`${BASE}/functions/v1/a`);',
  'tests/b.test.ts': 'await fetch(`${BASE}/functions/v1/b`);',
  'tests/c.test.ts': 'await fetch(`${BASE}/functions/v1/c`);',
  'tests/d.test.ts': 'await fetch(`${BASE}/functions/v1/d`);',
  'tests/a-unit.test.ts': 'import "../functions/a/index.ts";',
};
const EDGES = { endpoint: { match: '^functions/([a-z-]+)/' } };
const HTTP = [{ call: '/functions/v1/([a-z-]+)', in: 'functions/**' }];
const cfg = (http) => ({
  file_pattern: '^tests/.*\\.test\\.ts$',
  derive: { sources: '^(functions|tests)/.*\\.ts$', routes: '^pages/([a-z]+)\\.ts$', edge_kinds: { ...EDGES, ...(http === undefined ? {} : { http }) } },
});

describe('http edge kind', () => {
  afterEach(cleanup);

  test('a changed callee selects the tests of its callers, and of their callers, and the tests importing a caller', () => {
    const dir = repo(cfg(HTTP), FILES);
    write(dir, 'functions/b/index.ts', 'export const b = 2;');
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.files, ['tests/a-unit.test.ts', 'tests/a.test.ts', 'tests/b.test.ts', 'tests/d.test.ts']);
    assert.strictEqual(r.full, false);
  });

  test('a changed function nobody calls selects only its own tests', () => {
    const dir = repo(cfg(HTTP), FILES);
    write(dir, 'functions/c/index.ts', 'export const c = 2;');
    assert.deepStrictEqual(selected(dir).files, ['tests/c.test.ts']);
  });

  test('without the key the output is the endpoint edge alone (a known limit: no http edge)', () => {
    const dir = repo(cfg(), FILES);
    write(dir, 'functions/b/index.ts', 'export const b = 2;');
    assert.deepStrictEqual(selected(dir).files, ['tests/b.test.ts']);
  });

  test('an invalid regex, a call regex without a capture group, a bad shape or no endpoint kind is a config error (exit 2), not a crash', () => {
    for (const http of [[{ call: '(', in: 'functions/**' }], [{ call: '/functions/v1/[a-z]+', in: 'functions/**' }], [{ call: 'x(y)' }], 'nope', []]) {
      const dir = repo(cfg(http), FILES);
      const r = select(dir);
      assert.strictEqual(r.status, 2, JSON.stringify(http));
      assert.match(r.stderr, /http/);
    }
    const noEndpoint = repo({ file_pattern: '^tests/.*\\.test\\.ts$', derive: { sources: '^functions/.*\\.ts$', routes: '^p$', edge_kinds: { http: HTTP } } }, FILES);
    assert.strictEqual(select(noEndpoint).status, 2);
  });
});

describe('http edge kind: constants, shared libs, SQL callers', () => {
  afterEach(cleanup);
  const E = (body) => ({ ...FILES, 'functions/e/index.ts': body, 'tests/e.test.ts': 'await fetch(`${BASE}/functions/v1/e`);' });
  const BASE_SET = ['tests/a-unit.test.ts', 'tests/a.test.ts', 'tests/b.test.ts', 'tests/d.test.ts'];

  test('a callee held in a constant, in the URL or in a ${} part, is resolved one level', () => {
    for (const body of ["const CALLEE = 'b';\nawait fetch(`${BASE}/functions/v1/${CALLEE}`);", "const URL_B = '/functions/v1/b';\nawait fetch(URL_B);"]) {
      const dir = repo(cfg(HTTP), E(body));
      write(dir, 'functions/b/index.ts', 'export const b = 2;');
      assert.deepStrictEqual(selected(dir).files, [...BASE_SET, 'tests/e.test.ts'], body);
    }
  });

  test('a URL with a part nothing resolves calls every endpoint', () => {
    const dir = repo(cfg(HTTP), E('await fetch(`${BASE}/functions/v1/${pick()}`);'));
    write(dir, 'functions/c/index.ts', 'export const c = 2;');
    assert.deepStrictEqual(selected(dir).files, ['tests/c.test.ts', 'tests/e.test.ts']);
  });

  test('a call in a shared lib belongs to every endpoint importing it, through other libs', () => {
    const dir = repo(cfg(HTTP), {
      ...FILES,
      'functions/_shared/client.ts': 'export const call = () => fetch(`${BASE}/functions/v1/b`);',
      'functions/_shared/mid.ts': 'import { call } from "./client.ts";',
      'functions/g/index.ts': 'import "../_shared/mid.ts";',
      'tests/g.test.ts': 'await fetch(`${BASE}/functions/v1/g`);',
    });
    write(dir, 'functions/b/index.ts', 'export const b = 2;');
    assert.deepStrictEqual(selected(dir).files, [...BASE_SET, 'tests/g.test.ts']);
  });

  test('an endpoint a migration calls over http (pg_net) widens the selection and names the migration; another endpoint does not', () => {
    const config = { ...cfg([...HTTP, { call: '/functions/v1/([a-z-]+)', in: 'migrations/**' }]) };
    config.derive = { ...config.derive, migrations: { match: '^migrations/.*\\.sql$' } };
    const files = { ...FILES, 'migrations/001.sql': "select net.http_post(url := 'https://x.co/functions/v1/b');" };
    const dir = repo(config, files);
    write(dir, 'functions/b/index.ts', 'export const b = 2;');
    const r = selected(dir);
    assert.strictEqual(r.full, true);
    assert.match(r.reason, /migrations\/001\.sql/);
    write(dir, 'functions/b/index.ts', 'export const b = 1;');
    write(dir, 'functions/c/index.ts', 'export const c = 2;');
    assert.deepStrictEqual([selected(dir).full, selected(dir).files], [false, ['tests/c.test.ts']]);
  });
});
