'use strict';

// N+4: the sql edge's mention scan strips type and interface declarations from production sources. A declaration whose end it
// cannot place must leave MORE files selected, never fewer: every case below keeps the mention that the well-formed source keeps.
// src/other.ts names the object too, so a dropped mention shows as a missing test, not as the whole-suite widening of a name nobody uses.

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const { repo, write, selected, cleanup } = require('./preset-affected-fixture.js');

const CFG = {
  kind: 'integration',
  file_pattern: '^tests/.*\\.test\\.ts$',
  derive: { sources: '^(src|migrations)/.*\\.ts$', routes: '^pages/([a-z]+)\\.ts$', edge_kinds: { sql: true }, migrations: { match: '^migrations/.*\\.sql$' } },
};
const MENTION = 'export const q = "wallet_ledger";';
const FILES = {
  'migrations/001.sql': 'create table public.wallet_ledger (id int);',
  'src/other.ts': 'export const o = "wallet_ledger";',
  'tests/h.test.ts': 'import "../src/handler.ts";',
  'tests/o.test.ts': 'import "../src/other.ts";',
};
const run = (handler) => {
  const dir = repo(CFG, { ...FILES, 'src/handler.ts': handler });
  write(dir, 'migrations/001.sql', 'create table public.wallet_ledger (id int, n int);');
  return selected(dir);
};

describe('mention scan degrades to more files', () => {
  afterEach(cleanup);
  const wellFormed = () => run(`type A = { a: string };\n${MENTION}\n`);

  test('the well-formed source selects the test of the handler that names the object in a string', () => {
    const r = wellFormed();
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.files.includes('tests/h.test.ts'), r.files.join());
  });

  test('control: a name only inside a type declaration (a generated types file) is not a mention', () => {
    const r = run('export type Tables = {\n  "wallet_ledger": string;\n};\n');
    assert.ok(!r.files.includes('tests/h.test.ts'), r.files.join());
  });

  const ADVERSARIAL = {
    'an unterminated declaration': `export type A = {\n  a: string\n${MENTION}\n`,
    'a string holding an opening brace': `export function w() {\n  type A = "{";\n  ${MENTION}\n}\n`,
    'a template literal type holding a brace': `export function w() {\n  type A = \`\${string}-{\`;\n  ${MENTION}\n}\n`,
    'a comment holding an opening brace in a nested declaration': `export namespace N {\n  type A = {\n    // {\n    a: string;\n  };\n  ${MENTION}\n}\n`,
    'a string holding a closing brace': `type A = "}";\n${MENTION}\n`,
    'a SQL column named type inside a template literal': `export const ddl = \`\ncreate table t (\n  type text,\n  name text\n)\`;\n${MENTION}\n`,
    'a block comment holding braces in a declaration': `export function w() {\n  type A = {\n    /* { */ a: string;\n  };\n  ${MENTION}\n}\n`,
    'nested generics': `type A = Record<string, Array<{ a: Map<string, "x"> }>>;\n${MENTION}\n`,
    'a regex holding a quote and a brace after the declaration': `type A = { a: 1 };\nconst re = /"{/;\n${MENTION}\n`,
    'a comment-only tail': `type A = { a: 1 }; // {\n${MENTION}\n// }\n`,
  };
  for (const [name, source] of Object.entries(ADVERSARIAL)) {
    test(`${name}: the selection is a superset of the well-formed one`, () => {
      const base = wellFormed();
      const r = run(source);
      assert.strictEqual(r.status, 0, r.stderr);
      assert.ok(base.files.every((f) => r.files.includes(f)), `${r.files.join()} lacks ${base.files.join()}`);
      assert.ok(r.files.includes('tests/h.test.ts'));
    });
  }
});

describe('the scan walks literals and comments as the brace scan does', () => {
  afterEach(cleanup);
  const same = (name, source) => test(`${name}: the mention survives`, () => {
    const r = run(source);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.files.includes('tests/h.test.ts'), r.files.join());
  });
  same('a regex literal holding a quote before the name on one line', `const re = /"/; ${MENTION}\n`);
  same('a regex literal holding an apostrophe before the name', `const re = /'/g; ${MENTION}\n`);
  same('a template nesting a backtick in an expression before the name', `const t = \`\${"\`"}\`; ${MENTION}\n`);
  same('a block comment line starting with the word type', `/*\ntype of thing is here\n*/\n${MENTION}\n`);
  same('a block comment line starting with the word interface', `/*\ninterface notes for later;\n*/\n${MENTION}\n`);
  same('an apostrophe in a comment before the name', `// it's here\n${MENTION}\n`);
  same('a regex holding // after return', `export const a = (u) => { return /\\/\\//.test(u) ? "wallet_ledger" : ""; };\n`);
  same('a regex holding // after =>', `export const a = (u) => /^https?:\\/\\//.test(u) && "wallet_ledger";\n`);
  same('a regex holding a quote after return', `export const a = (u) => { return /"/.test(u) ? "wallet_ledger" : ""; };\n`);
  same('a regex holding a quote after =>', `export const a = (u) => /'/.test(u) && "wallet_ledger";\n`);
  for (const kw of ['typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'new', 'yield', 'await', 'else', 'do']) {
    same(`a regex holding // after ${kw}`, `${kw} /\\/\\//; ${MENTION}\n`);
  }
  same('a division is no regex: a name after a/b stays', `const r = (a) / 2; const s = a / b; ${MENTION}\n`);

  test('control: a name only inside a comment is not a mention', () => {
    const r = run('// "wallet_ledger"\nexport const z = 1;\n');
    assert.ok(!r.files.includes('tests/h.test.ts'), r.files.join());
  });
});
