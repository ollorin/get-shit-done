'use strict';

// N+4 review fixes: the SQL callers/writers closure (C1), grants on other object kinds (H1) and the mention scan of long
// and multi-line literals (H2), through the real affected-tests.mjs on a git fixture.

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const { repo, write, selected, cleanup } = require('./preset-affected-fixture.js');

const CFG = {
  kind: 'integration',
  file_pattern: '^tests/.*\\.test\\.ts$',
  derive: {
    sources: '^(src|tests)/.*\\.ts$',
    routes: '^pages/([a-z]+)/index\\.ts$',
    edge_kinds: { sql: true },
    migrations: { match: '^migrations/.*\\.sql$' },
  },
};
const fn = (name, body, extra = '') => `create or replace function public.${name}() returns int language sql${extra} as $$ ${body} $$;\n`;
const mention = (...names) => Object.fromEntries(names.map((n) => [`tests/${n}.test.ts`, `await rpc("${n}");`]));

describe('sql closure (C1)', () => {
  afterEach(cleanup);

  test('a replaced inner function selects the tests of its outer callers, transitively', () => {
    const dir = repo(CFG, {
      'migrations/001.sql': fn('inner_fn', 'select 1') + fn('outer_fn', 'select public.inner_fn()') + fn('top_fn', 'select outer_fn()') + fn('lone_fn', 'select 1'),
      ...mention('inner_fn', 'outer_fn', 'top_fn', 'lone_fn'),
    });
    write(dir, 'migrations/002.sql', fn('inner_fn', 'select 2'));
    const r = selected(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([r.full, r.files], [false, ['tests/inner_fn.test.ts', 'tests/outer_fn.test.ts', 'tests/top_fn.test.ts']]);
  });

  test('a replaced trigger function selects the tests of the writers of the tables it fires on', () => {
    const dir = repo(CFG, {
      'migrations/001.sql': 'create table public.t (x int);\n' + fn('trg', 'begin return new; end').replace('returns int', 'returns trigger')
        + 'create trigger t_trg before insert on public.t for each row execute function public.trg();\n' + fn('write_t', 'insert into public.t values (1)'),
      ...mention('trg', 'write_t', 'idle'),
    });
    write(dir, 'migrations/002.sql', fn('trg', 'begin return null; end').replace('returns int', 'returns trigger'));
    assert.deepStrictEqual(selected(dir).files, ['tests/trg.test.ts', 'tests/write_t.test.ts']);
  });

  test('a constraint added to a table selects the tests of the functions that write it', () => {
    const dir = repo(CFG, {
      'migrations/001.sql': 'create table public.t (x int);\n' + fn('write_t', 'insert into public.t values (1)') + fn('wrap_t', 'select write_t()'),
      ...mention('t', 'write_t', 'wrap_t', 'idle'),
    });
    write(dir, 'migrations/002.sql', 'alter table public.t add constraint c check (x > 0);\n');
    const r = selected(dir);
    assert.deepStrictEqual([r.full, r.files], [false, ['tests/t.test.ts', 'tests/wrap_t.test.ts', 'tests/write_t.test.ts']]);
  });

  test('functions that call each other terminate and select each other', () => {
    const dir = repo(CFG, {
      'migrations/001.sql': fn('ping', 'select pong()') + fn('pong', 'select ping()'),
      ...mention('ping', 'pong'),
    });
    write(dir, 'migrations/002.sql', fn('ping', 'select pong() + 1'));
    assert.deepStrictEqual(selected(dir).files, ['tests/ping.test.ts', 'tests/pong.test.ts']);
  });

  test('a function body the parser cannot read widens to the whole suite with the reason printed', () => {
    const dir = repo(CFG, {
      'migrations/001.sql': 'create function public.std() returns int language sql return 1;\n' + fn('inner_fn', 'select 1'),
      ...mention('inner_fn', 'idle'),
    });
    write(dir, 'migrations/002.sql', fn('inner_fn', 'select 2'));
    const r = selected(dir);
    assert.deepStrictEqual([r.full, r.files], [true, ['tests/idle.test.ts', 'tests/inner_fn.test.ts']]);
    assert.match(JSON.stringify(r.why), /body/);
  });
});

describe('grants on other object kinds (H1)', () => {
  afterEach(cleanup);
  const FILES = { 'migrations/001.sql': 'select 1;\n', ...mention('thing', 'idle'), 'tests/words.test.ts': '// sequence procedure routine type domain\n' };

  test('a grant or revoke on a sequence, procedure, routine, type or domain places the object, not the keyword', () => {
    for (const s of ['revoke all on sequence public.thing from r', 'grant execute on procedure public.thing(int) to r', 'grant usage on type public.thing to r',
      'grant execute on routine public.thing(int) to r', 'grant usage on domain public.thing to r']) {
      const dir = repo(CFG, FILES);
      write(dir, 'migrations/002.sql', `${s};\n`);
      const r = selected(dir);
      assert.deepStrictEqual([r.full, r.files], [false, ['tests/thing.test.ts']], s);
    }
  });

  test('a grant on a language, database or all sequences widens', () => {
    for (const s of ['grant usage on language plpgsql to r', 'grant connect on database d to r', 'grant usage on all sequences in schema public to r']) {
      const dir = repo(CFG, FILES);
      write(dir, 'migrations/002.sql', `${s};\n`);
      assert.strictEqual(selected(dir).full, true, s);
    }
  });
});

describe('mention scan of long and multi-line literals (H2)', () => {
  afterEach(cleanup);

  test('a name inside a multi-line template or a literal over 200 characters still selects the file and its tests', () => {
    const long = `${'x'.repeat(300)} player_accounts`;
    const dir = repo(CFG, {
      'migrations/001.sql': 'select 1;\n',
      'src/a.ts': 'export const q = `\n  id,\n  player_accounts!inner (\n id )\n`;\n',
      'src/b.ts': `export const q = "${long}";\n`,
      'tests/a.test.ts': 'import "../src/a.ts";',
      'tests/b.test.ts': 'import "../src/b.ts";',
      'tests/direct.test.ts': 'await rpc("player_accounts");',
      'tests/idle.test.ts': 'export {};',
    });
    write(dir, 'migrations/002.sql', 'alter table public.player_accounts add column x int;\n');
    const r = selected(dir);
    assert.deepStrictEqual([r.full, r.files], [false, ['tests/a.test.ts', 'tests/b.test.ts', 'tests/direct.test.ts']]);
  });
});

describe('comments are not definitions or part of one (H1)', () => {
  afterEach(cleanup);
  const stmt = (name, body) => `create or replace function public.${name}() returns int language sql as $$ ${body} $$;\n`;
  const change = (dir) => { write(dir, 'migrations/002.sql', fn('inner_fn', 'select 2')); return selected(dir); };

  test('a ; in a comment between the header and AS $$ leaves the body readable, so the closure narrows', () => {
    const header = 'create or replace function public.outer_fn() returns int language sql security definer\n  -- catalog/operator; kept apart\n  as $$ select inner_fn() $$;\n';
    const dir = repo(CFG, { 'migrations/001.sql': fn('inner_fn', 'select 1') + header, ...mention('inner_fn', 'outer_fn', 'idle') });
    const r = change(dir);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual([r.full, r.files], [false, ['tests/inner_fn.test.ts', 'tests/outer_fn.test.ts']]);
  });

  test('a comment reading CREATE FUNCTION x( defines nothing and swallows nothing', () => {
    const text = fn('inner_fn', 'select 1') + '-- CREATE FUNCTION grants PUBLIC EXECUTE to nobody\n' + stmt('outer_fn', 'select inner_fn()') + '/* create function ghost() returns int language sql as $$ select inner_fn() $$; */\n';
    const dir = repo(CFG, { 'migrations/001.sql': text, ...mention('inner_fn', 'outer_fn', 'ghost', 'grants') });
    const r = change(dir);
    assert.deepStrictEqual([r.full, r.files], [false, ['tests/inner_fn.test.ts', 'tests/outer_fn.test.ts']]);
  });

  test('a nested block comment ends at its own closing mark', () => {
    const text = fn('inner_fn', 'select 1') + '/* outer /* inner */ create function ghost() returns int language sql as $$ select inner_fn() $$; */\n' + stmt('outer_fn', 'select inner_fn()');
    const dir = repo(CFG, { 'migrations/001.sql': text, ...mention('inner_fn', 'outer_fn', 'ghost') });
    assert.deepStrictEqual(change(dir).files, ['tests/inner_fn.test.ts', 'tests/outer_fn.test.ts']);
  });

  test("-- and /* inside a string literal are no comment: the statement after them on the line is kept", () => {
    const text = fn('inner_fn', 'select 1') + 'create table public.t (x int);\ninsert into public.t values (\'--\'); insert into public.t values (\'/*\'); create policy p on public.t using (inner_fn() > 0);\nselect 1 /* end */;\n';
    const dir = repo(CFG, { 'migrations/001.sql': text, ...mention('inner_fn', 't', 'idle') });
    assert.deepStrictEqual(change(dir).files, ['tests/inner_fn.test.ts', 'tests/t.test.ts']);
  });

  test('-- and /* inside a dollar-quoted body are body text: the function after it is still defined and its caller is found', () => {
    const text = fn('inner_fn', 'select 1') + stmt('mid_fn', 'select inner_fn() /* open') + stmt('low_fn', 'select mid_fn() -- tail') + stmt('outer_fn', 'select low_fn()');
    const dir = repo(CFG, { 'migrations/001.sql': text, ...mention('inner_fn', 'mid_fn', 'low_fn', 'outer_fn', 'idle') });
    assert.deepStrictEqual(change(dir).files, ['tests/inner_fn.test.ts', 'tests/low_fn.test.ts', 'tests/mid_fn.test.ts', 'tests/outer_fn.test.ts']);
  });
});
