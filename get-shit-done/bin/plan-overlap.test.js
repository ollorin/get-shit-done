'use strict';
const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const P = require('./plan-overlap.js');

const TOOL = path.join(__dirname, 'gsd-tools.js');
let dir;
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const plan = (rel, { n = 1, files = [], deps = [] }) => write(rel, `---\nphase: 1\nplan: ${n}\ndepends_on: [${deps.join(', ')}]\nfiles_modified: [${files.join(', ')}]\n---\nbody\n`);
const run = (args) => spawnSync('node', [TOOL, ...args], { cwd: dir, encoding: 'utf8' });

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-overlap-')); spawnSync('git', ['init', '-q'], { cwd: dir }); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('plan overlap', () => {
  const reasons = (a, b) => { plan('a.md', { n: 1, ...a }); plan('b.md', { n: 2, ...b }); return P.cmdOverlap(dir, 'a.md', 'b.md'); };
  test('disjoint files pass', () => assert.deepStrictEqual(reasons({ files: ['src/a.js'] }, { files: ['src/b.js', 'docs/x.md'] }), { disjoint: true, reasons: [] }));
  test('a shared file', () => assert.match(reasons({ files: ['src/a.js'] }, { files: ['src/a.js'] }).reasons[0], /shared file src\/a\.js/));
  test('a directory prefix covers a file, at a path boundary only', () => {
    assert.match(reasons({ files: ['src/lib/'] }, { files: ['src/lib/x.js'] }).reasons[0], /directory prefix src\/lib covers src\/lib\/x\.js/);
    assert.strictEqual(reasons({ files: ['src/lib'] }, { files: ['src/library/x.js'] }).disjoint, true);
  });
  test('a phase captures directory is no conflict, a shared capture file still is', () => {
    const c = '.planning/phases/34-x/captures';
    assert.strictEqual(reasons({ files: [c, 'src/a.js'] }, { files: [c, 'src/b.js'] }).disjoint, true);
    assert.strictEqual(reasons({ files: [c] }, { files: [`${c}/01-t1.txt`] }).disjoint, true);
    assert.match(reasons({ files: [`${c}/01-t1.txt`] }, { files: [`${c}/01-t1.txt`] }).reasons[0], /shared file .*01-t1\.txt/);
  });
  test('two migrations', () => assert.deepStrictEqual(reasons({ files: ['db/migrations/1_a.sql'] }, { files: ['db/migrations/2_b.sql'] }).reasons, ['both plans add migrations']));
  test('two UI specs', () => assert.deepStrictEqual(reasons({ files: ['tests/a.spec.ts'] }, { files: ['e2e/b.ts'] }).reasons, ['both plans touch UI specs']));
  test('a dependency, either direction, with or without leading zeros', () => {
    assert.deepStrictEqual(reasons({ files: ['a.js'] }, { files: ['b.js'], deps: ['"1-01"'] }).reasons, ['one plan depends on the other']);
    assert.strictEqual(reasons({ files: ['a.js'], deps: ['"1-02"'] }, { files: ['b.js'] }).disjoint, false);
  });
  describe('verdicts that must not say disjoint', () => {
    const raw = (rel, n, filesLine) => write(rel, `---\nphase: 1\nplan: ${n}\ndepends_on: []\n${filesLine}\n---\nbody\n`);
    const pair = (a, b) => { raw('a.md', 1, `files_modified: [${a}]`); raw('b.md', 2, `files_modified: [${b}]`); return P.cmdOverlap(dir, 'a.md', 'b.md'); };
    test('a glob is refused, not compared with a file', () => assert.match(pair('src/*.js', 'src/a.js').error, /glob/));
    test('bracket route segments compare literally', () => {
      const p = '"app/[locale]/page.tsx"';
      assert.match(pair(p, p).reasons[0], /shared file app\/\[locale\]\/page\.tsx/);
      assert.strictEqual(pair(p, '"app/[id]/page.tsx"').disjoint, true);
    });
    test('an absolute path equals its repo-relative form', () => assert.match(pair(`${dir}/src/a.js`, 'src/a.js').reasons[0], /shared file src\/a\.js/));
    test('paths compare in lower case', () => assert.strictEqual(pair('Src/A.js', 'src/a.js').disjoint, false));
    test('src/../src/a.js is src/a.js', () => assert.strictEqual(pair('src/../src/a.js', 'src/a.js').disjoint, false));
    test('a backslash path equals the slash path', () => assert.strictEqual(pair('"src\\\\a.js"', 'src/a.js').disjoint, false));
    test('package.json and package-lock.json always overlap', () => assert.match(pair('package.json', 'package-lock.json').reasons[0], /shared files/));
    test('STATE.md, ROADMAP.md and config.json under .planning always overlap', () => {
      assert.strictEqual(pair('.planning/STATE.md', 'x/a.js').disjoint, true);
      assert.strictEqual(pair('.planning/STATE.md', '.planning/ROADMAP.md').disjoint, false);
      assert.strictEqual(pair('.planning/REQUIREMENTS.md', '.planning/config.json').disjoint, false);
      assert.strictEqual(pair('.github/workflows/ci.yml', 'yarn.lock').disjoint, false);
    });
    test('a comma string, a nested map and an empty list are refused', () => {
      raw('b.md', 2, 'files_modified: [src/b.js]');
      raw('a.md', 1, 'files_modified: src/a.js, src/c.js');
      assert.match(P.cmdOverlap(dir, 'a.md', 'b.md').error, /flat list/);
      raw('a.md', 1, 'files_modified:\n  create:\n    - src/a.js');
      assert.match(P.cmdOverlap(dir, 'a.md', 'b.md').error, /flat list/);
      raw('a.md', 1, 'files_modified: []');
      assert.match(P.cmdOverlap(dir, 'a.md', 'b.md').error, /empty/);
      raw('a.md', 1, 'depends_on: []');
      assert.match(P.cmdOverlap(dir, 'a.md', 'b.md').error, /empty/);
    });
    test('two real dispatch begin --plan calls on a plan without files_modified are refused', () => {
      raw('a.md', 1, 'files_modified: [src/a.js]'); raw('b.md', 2, 'depends_on: []');
      const begin = (id, p) => run(['dispatch', 'begin', '--phase', '1', '--role', 'executor', '--id', id, '--plan', p]);
      assert.strictEqual(begin('a', 'a.md').status, 0);
      const second = begin('b', 'b.md');
      assert.strictEqual(second.status, 1);
      assert.match(second.stdout + second.stderr, /files_modified/);
    });
  });
  describe('two plans that both add migrations', () => {
    const mig = (rel, { phase, n = 1, file, objs, files = [], deps = '' }) => write(rel, `---\nphase: ${phase}\nplan: ${n}\ndepends_on: [${deps}]\nfiles_modified: [${[file, ...files].join(', ')}]\n${objs === undefined ? '' : `db_objects: ${objs}\n`}---\nbody\n`);
    // Verdict of the pair in both orders; the reasons may name the plans in either order, so they are sorted.
    const both = (a, b) => {
      mig('a.md', { phase: 1, file: 'db/migrations/001_a.sql', objs: '[public.fn_a]', ...a });
      mig('b.md', { phase: 2, file: 'db/migrations/002_b.sql', objs: '[public.fn_b]', ...b });
      const [x, y] = [P.cmdOverlap(dir, 'a.md', 'b.md'), P.cmdOverlap(dir, 'b.md', 'a.md')];
      assert.strictEqual(x.disjoint, y.disjoint);
      assert.strictEqual(x.reasons.length, y.reasons.length);
      return { disjoint: x.disjoint, text: x.reasons.join('\n'), reversed: y.reasons.join('\n') };
    };
    const refused = (a, b, re) => { const r = both(a, b); assert.strictEqual(r.disjoint, false); assert.match(r.text, re); assert.match(r.reversed, re); };

    test('different phases with disjoint db_objects are allowed', () => assert.strictEqual(both({}, {}).disjoint, true));
    test('the same phase stays refused, whatever db_objects says and however the phase is spelled', () => {
      refused({}, { phase: 1, n: 2 }, /^both plans add migrations$/);
      refused({ phase: '01-core' }, { phase: 1, n: 2 }, /^both plans add migrations$/);
      refused({ phase: '418A-x' }, { phase: '418a-x', n: 2 }, /^both plans add migrations$/);
    });
    test('a plan whose phase cannot be read, or contradicts its file name, is refused', () => {
      refused({ phase: '""' }, {}, /phase of plan .* cannot be read/);
      refused({ phase: '1.10' }, {}, /phase of plan .* cannot be read/);
      mig('3-01-PLAN.md', { phase: 1, file: 'db/migrations/001_a.sql', objs: '[public.fn_a]' });
      assert.match(P.cmdOverlap(dir, '3-01-PLAN.md', 'b.md').reasons.join(), /phase of plan .* cannot be read/);
    });
    test('an unquoted phase 1.10 (a YAML number) takes the phase of its file name', () => {
      mig('1.10-01-PLAN.md', { phase: '1.10', file: 'db/migrations/001_a.sql', objs: '[public.fn_a]' });
      mig('1.1-01-PLAN.md', { phase: '1.1', file: 'db/migrations/002_b.sql', objs: '[public.fn_b]' });
      assert.strictEqual(P.cmdOverlap(dir, '1.10-01-PLAN.md', '1.1-01-PLAN.md').disjoint, true);
    });
    for (const [name, objs, re] of [
      ['missing', undefined, /plan 1-01 has no db_objects; add/],
      ['empty', '[]', /plan 1-01 has no db_objects; add/],
      ['null', '', /plan 1-01 has no db_objects; add/],
      ['a plain string', 'public.fn_a', /plan 1-01: db_objects must be a flat list/],
      ['a nested map', '\n  create:\n    - public.fn_a', /plan 1-01: db_objects must be a flat list/],
      ['a non-string entry', '[public.fn_a, 7]', /plan 1-01: db_objects must be a flat list/],
      ['a blank entry', '[public.fn_a, " "]', /plan 1-01: db_objects must be a flat list/],
      ['unqualified', '[fn_a]', /plan 1-01: db_objects entry "fn_a" .*schema\.name/],
      ['a bare schema name', '[public]', /plan 1-01: db_objects entry "public" .*schema\.name/],
      ['three name parts', '[public.orders.my_trigger]', /my_trigger" .*schema\.name/],
      ['prose', '["function public.fn_a"]', /function public\.fn_a" .*schema\.name/],
      ['an empty name part', '["public."]', /"public\." .*schema\.name/],
      ['an unquoted argument list split by YAML', '[public.fn_a(int, text)]', /public\.fn_a\(int" .*schema\.name/],
      ['schema-wide', '["public.*"]', /plan 1-01: db_objects entry "public\.\*" .*schema-wide.*runs alone/],
      ['a name wildcard', '["public.fn_%"]', /schema-wide/],
    ]) test(`db_objects ${name} is refused and the plan is named`, () => refused({ objs }, {}, re));
    test('both plans without db_objects are both named', () => {
      const r = both({ objs: undefined }, { objs: undefined });
      assert.match(r.text, /plan 1-01 has no db_objects/);
      assert.match(r.text, /plan 2-01 has no db_objects/);
    });
    test('one shared object is a refusal that names it; case, quotes and the argument list do not hide it', () => {
      for (const other of ['public.orders', 'PUBLIC.Orders', "'\"public\".\"Orders\"'", '"public.orders(integer, numeric(10,2))"', '"public.orders ()"', '"`public`.`orders`"']) {
        refused({ objs: '[public.fn_a, public.orders]' }, { objs: `[public.fn_b, ${other}]` }, /^both plans change database object public\.orders$/);
      }
    });
    test('the same name in two schemas is two objects', () => assert.strictEqual(both({ objs: '[app.orders]' }, { objs: '[audit.orders]' }).disjoint, true));
    test('two migration files with one leading version are refused', () => {
      for (const [x, y] of [
        ['db/migrations/20250101_a.sql', 'db/migrations/20250101_b.sql'],
        ['db/migrations/20250101_a.sql', 'db/migrations/ROLLBACK_20250101_b.sql'],
        ['db/migrations/0007_a.sql', 'db/migrations/7_b.sql'],
        ['db/migrations/V7__a.sql', 'db/migrations/v7__b.sql'],
        ['prisma/migrations/20250101_a/migration.sql', 'prisma/migrations/20250101_b/migration.sql'],
        ['db/migrations/2025_01_01_120000_a.php', 'db/migrations/2025_01_01_120000_b.php'],
      ]) refused({ file: x }, { file: y }, /^both plans take migration version /);
      assert.strictEqual(both({ file: 'db/migrations/2025_01_01_120000_a.php' }, { file: 'db/migrations/2025_01_01_120001_b.php' }).disjoint, true);
      assert.strictEqual(both({ file: 'prisma/migrations/20250101_a/migration.sql' }, { file: 'prisma/migrations/20250102_b/migration.sql' }).disjoint, true);
    });
    test('a migrations directory instead of a file is refused: its versions cannot be compared', () => {
      refused({ file: 'a/migrations' }, { file: 'b/migrations/002_b.sql' }, /plan 1-01 lists the directory a\/migrations/);
      refused({ file: 'a/migrations/tenant' }, { file: 'b/migrations/002_b.sql' }, /plan 1-01 lists the directory a\/migrations\/tenant/);
    });
    test('the other reasons still apply to a pair with disjoint db_objects', () => {
      refused({ files: ['src/a.js'] }, { files: ['src/a.js'] }, /^shared file src\/a\.js$/);
      refused({ files: ['package.json'] }, { files: ['yarn.lock'] }, /^both plans touch shared files/);
      refused({ files: ['e2e/a.ts'] }, { files: ['e2e/b.ts'] }, /^both plans touch UI specs$/);
      refused({}, { deps: '"1-01"' }, /^one plan depends on the other$/);
      refused({ file: 'db/migrations/002_b.sql' }, {}, /^shared file db\/migrations\/002_b\.sql$/);
    });
    test('db_objects is not asked for when only one plan adds a migration', () => assert.strictEqual(both({ objs: undefined }, { file: 'src/b.js', objs: undefined }).disjoint, true));
    test('overlap() on plan objects without the new fields still refuses', () => {
      const bare = (f) => ({ files: [f], depends_on: [] });
      assert.strictEqual(P.overlap(bare('db/migrations/1_a.sql'), bare('db/migrations/2_b.sql')).length > 0, true);
    });
  });
  test('CLI exits 1 with the reasons on overlap, 0 when disjoint', () => {
    plan('a.md', { n: 1, files: ['x.js'] }); plan('b.md', { n: 2, files: ['x.js'] }); plan('c.md', { n: 3, files: ['y.js'] });
    const bad = run(['plan', 'overlap', 'a.md', 'b.md']);
    assert.strictEqual(bad.status, 1);
    assert.match(bad.stdout, /shared file x\.js/);
    assert.strictEqual(run(['plan', 'overlap', 'a.md', 'c.md']).status, 0);
  });
});

describe('claims check', () => {
  const claims = '## 2 - Other (CLAIMED 2026-01-01)\n\n| File | Plan | Note |\n|---|---|---|\n| `src/held/` | `2-01` | x |\n\n## 3 - Soon (PLANNED 2026-01-01)\n\n| `src/soon.js` | `3-01` | x |\n\n## 1 - Mine (CLAIMED 2026-01-01)\n\n| `src/mine.js` | `1-01` | x |\n';
  test('a CLAIMED row of another lane blocks; PLANNED rows and the own lane do not', () => {
    write('.tmp/phase-file-claims.md', claims);
    plan('p.md', { files: ['src/held/x.js', 'src/soon.js', 'src/mine.js', 'src/free.js'] });
    const r = P.cmdClaimsCheck(dir, 'p.md', '1', undefined);
    assert.deepStrictEqual(r.conflicts.map((c) => [c.file, c.lane]), [['src/held/x.js', '2 - Other']]);
    assert.strictEqual(run(['claims', 'check', 'p.md', '--lane', '1']).status, 1);
  });
  test('no claims file means clear', () => {
    plan('p.md', { files: ['src/a.js'] });
    assert.strictEqual(run(['claims', 'check', 'p.md']).status, 0);
  });
});
