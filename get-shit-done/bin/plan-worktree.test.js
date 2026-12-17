'use strict';
// Walks the two-executor procedure of workflows/execute-phase.md in a temp repo through `gsd-tools worktree`, plus reap, rerun and concurrency.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const TOOL = path.join(__dirname, 'gsd-tools.js');
let repo;
const git = (...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' });
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
const plan = (rel, n, file) => write(rel, `---\nphase: 1\nplan: ${n}\ndepends_on: []\nfiles_modified: [${file}]\n---\nbody\n`);

beforeEach(() => { repo = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-wt-')); git('init', '-q', '-b', 'phase'); plan('a.md', 1, 'src/a.js'); plan('b.md', 2, 'src/b.js'); git('add', '.'); git('commit', '-q', '-m', 'base'); });
afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

const gsd = (...args) => { const r = spawnSync('node', [TOOL, ...args], { cwd: repo, encoding: 'utf8' }); return { status: r.status, json: r.stdout.trim().startsWith('{') ? JSON.parse(r.stdout) : null, text: r.stdout + r.stderr }; };
const rows = () => { const db = require('./state-store.js').openStore(repo); try { return db.prepare('SELECT * FROM worktrees ORDER BY path').all(); } finally { db.close(); } };
const wtPath = (id) => path.join(fs.realpathSync(path.join(repo, '.tmp')), `wt-1-${id}`);
const commitIn = (id, file, text) => {
  const wt = wtPath(id);
  fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
  fs.writeFileSync(path.join(wt, file), text);
  const c = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
  assert.strictEqual(spawnSync('git', [...c, 'add', file], { cwd: wt }).status, 0);
  assert.strictEqual(spawnSync('git', [...c, 'commit', '-q', '-m', id, '--', file], { cwd: wt }).status, 0);
};
const branchExists = (id) => git('rev-parse', '--verify', '--quiet', `refs/heads/wt/1-${id}`).status === 0;
// A dead pid is not enough: ownerOf needs a live process to record its start time, so register under a live child, then kill it.
const addOrphan = async (id) => {
  const child = spawn('sleep', ['30']);
  const exited = new Promise((r) => child.on('exit', r));
  const r = gsd('worktree', 'add', '--phase', '1', '--plan', id, '--owner-pid', String(child.pid));
  child.kill();
  await exited;
  return r;
};

test('two disjoint plans: registered worktrees, a commit in each, two --no-ff merges, removal', () => {
  assert.strictEqual(gsd('plan', 'overlap', 'a.md', 'b.md').status, 0);
  for (const id of ['1-01', '1-02']) {
    const r = gsd('worktree', 'add', '--phase', '1', '--plan', id, '--owner-pid', String(process.pid));
    assert.strictEqual(r.status, 0, r.text);
    assert.deepStrictEqual([r.json.created, r.json.branch], [true, `wt/1-${id}`]);
  }
  const table = rows();
  assert.strictEqual(table.length, 2);
  assert.ok(table.every((w) => w.base === 'phase' && w.phase_id === '1' && w.owner_pid === process.pid && w.branch.startsWith('wt/1-')));
  for (const [id, file] of [['1-01', 'src/a.js'], ['1-02', 'src/b.js']]) commitIn(id, file, id);
  for (const id of ['1-01', '1-02']) assert.strictEqual(git('merge', '--no-ff', '-m', `merge ${id}`, `wt/1-${id}`).status, 0);
  assert.strictEqual(fs.readFileSync(path.join(repo, 'src/a.js'), 'utf8'), '1-01');
  assert.strictEqual(fs.readFileSync(path.join(repo, 'src/b.js'), 'utf8'), '1-02');
  for (const id of ['1-01', '1-02']) assert.strictEqual(gsd('worktree', 'remove', '--phase', '1', '--plan', id).json.removed, true);
  assert.strictEqual(git('worktree', 'list').stdout.trim().split('\n').length, 1);
  assert.strictEqual(rows().length, 0);
});

test('reap reports a failed removal as kept remove_failed and still removes the other orphan', async () => {
  assert.strictEqual((await addOrphan('1-01')).status, 0);
  const locked = wtPath('1-01');
  assert.strictEqual(git('worktree', 'lock', locked).status, 0);
  const r = gsd('worktree', 'reap');
  assert.strictEqual(r.status, 0, r.text);
  assert.deepStrictEqual(r.json.kept.map((w) => [w.path, w.reason]), [[locked, 'remove_failed']]);
  assert.strictEqual(r.json.removed.length, 0);
  assert.strictEqual(rows().length, 1);
  assert.strictEqual(git('worktree', 'unlock', locked).status, 0);
});

test('reap removes a clean orphan and leaves a live-owner worktree', async () => {
  assert.strictEqual((await addOrphan('1-01')).status, 0);
  assert.strictEqual(gsd('worktree', 'add', '--phase', '1', '--plan', '1-02', '--owner-pid', String(process.pid)).status, 1, 'orphan blocks a new add');
  const r = gsd('worktree', 'reap');
  assert.deepStrictEqual(r.json.removed.map((w) => w.path), [wtPath('1-01')]);
  assert.strictEqual(r.json.live, 0);
  assert.ok(!fs.existsSync(wtPath('1-01')) && !branchExists('1-01') && rows().length === 0);
  assert.strictEqual(gsd('worktree', 'add', '--phase', '1', '--plan', '1-02', '--owner-pid', String(process.pid)).status, 0);
  const live = gsd('worktree', 'reap');
  assert.deepStrictEqual([live.json.live, live.json.removed.length, live.json.kept.length], [1, 0, 0]);
});

test('reap keeps dirty and unmerged orphans untouched', async () => {
  await addOrphan('1-01');
  fs.writeFileSync(path.join(wtPath('1-01'), 'wip.txt'), 'wip');
  const dirty = gsd('worktree', 'reap');
  assert.deepStrictEqual(dirty.json.kept.map((w) => w.reason), ['dirty']);
  assert.ok(fs.existsSync(wtPath('1-01')) && branchExists('1-01'));
  fs.rmSync(path.join(wtPath('1-01'), 'wip.txt'));
  commitIn('1-01', 'src/a.js', 'x');
  const unmerged = gsd('worktree', 'reap');
  assert.deepStrictEqual(unmerged.json.kept.map((w) => w.reason), ['unmerged']);
  assert.ok(fs.existsSync(wtPath('1-01')) && branchExists('1-01') && rows().length === 1);
});

test('reap removes an orphan lane whose only changes are store-generated files', async () => {
  await addOrphan('1-01');
  ['.planning/state/kv.jsonl', '.planning/gsd-state.db', '.planning/STATE.md'].forEach((f) => { fs.mkdirSync(path.dirname(path.join(wtPath('1-01'), f)), { recursive: true }); fs.writeFileSync(path.join(wtPath('1-01'), f), 'x'); });
  const r = gsd('worktree', 'reap');
  assert.deepStrictEqual(r.json.kept, []);
  assert.ok(!fs.existsSync(wtPath('1-01')) && !branchExists('1-01') && rows().length === 0);
});

test('reap and remove keep an orphan lane that holds a nested plan worktree with uncommitted work', async () => {
  write('.gitignore', '.tmp/\n');
  git('add', '.gitignore');
  git('commit', '-q', '-m', 'ignore');
  const child = spawn('sleep', ['30']);
  const exited = new Promise((r) => child.on('exit', r));
  const owner = String(child.pid);
  const lane = gsd('worktree', 'add', '--phase', '1', '--owner-pid', owner);
  assert.strictEqual(lane.status, 0, lane.text);
  const nested = spawnSync('node', [TOOL, 'worktree', 'add', '--phase', '1', '--plan', '1-01', '--owner-pid', owner], { cwd: lane.json.path, encoding: 'utf8' });
  assert.strictEqual(nested.status, 0, nested.stderr);
  const work = path.join(JSON.parse(nested.stdout).path, 'work.txt');
  fs.writeFileSync(work, 'uncommitted');
  child.kill();
  await exited;
  const r = gsd('worktree', 'reap');
  assert.ok(r.json.kept.some((w) => w.path === lane.json.path && w.reason === 'contains_worktree'), r.text);
  assert.ok(!r.json.removed.some((w) => w.path === lane.json.path));
  assert.strictEqual(fs.readFileSync(work, 'utf8'), 'uncommitted');
  const rm = gsd('worktree', 'remove', '--phase', '1');
  assert.strictEqual(rm.status, 1);
  assert.match(rm.text, /contains_worktree/);
  assert.ok(fs.existsSync(work));
});

test('a rerun adopts a dirty orphan, or attaches the branch left behind', async () => {
  await addOrphan('1-01');
  fs.writeFileSync(path.join(wtPath('1-01'), 'wip.txt'), 'wip');
  const again = gsd('worktree', 'add', '--phase', '1', '--plan', '1-01', '--owner-pid', String(process.pid));
  assert.strictEqual(again.status, 0, again.text);
  assert.deepStrictEqual([again.json.reused, again.json.created, again.json.branch], [true, false, 'wt/1-1-01']);
  assert.ok(fs.existsSync(path.join(wtPath('1-01'), 'wip.txt')));
  assert.strictEqual(rows()[0].owner_pid, process.pid);
  // row deleted, worktree gone, branch left
  const db = require('./state-store.js').openStore(repo);
  db.prepare('DELETE FROM worktrees').run();
  db.close();
  assert.strictEqual(git('worktree', 'remove', '--force', wtPath('1-01')).status, 0);
  const attach = gsd('worktree', 'add', '--phase', '1', '--plan', '1-01', '--owner-pid', String(process.pid));
  assert.strictEqual(attach.status, 0, attach.text);
  assert.strictEqual(attach.json.created, true);
  assert.strictEqual(rows().length, 1);
});

test('two concurrent adds of one plan: one creates, one adopts, one row', async () => {
  const one = () => new Promise((resolve) => {
    const c = spawn('node', [TOOL, 'worktree', 'add', '--phase', '1', '--plan', '1-01', '--owner-pid', String(process.pid)], { cwd: repo });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.on('exit', (code) => resolve({ code, json: JSON.parse(out) }));
  });
  const [x, y] = await Promise.all([one(), one()]);
  assert.deepStrictEqual([x.code, y.code], [0, 0]);
  assert.strictEqual([x, y].filter((r) => r.json.created).length, 1);
  assert.strictEqual(rows().length, 1);
  assert.strictEqual(git('worktree', 'list').stdout.trim().split('\n').length, 2);
});

test('remove refuses an unmerged branch without --force, is idempotent', () => {
  gsd('worktree', 'add', '--phase', '1', '--plan', '1-01', '--owner-pid', String(process.pid));
  commitIn('1-01', 'src/a.js', 'x');
  assert.strictEqual(gsd('worktree', 'remove', '--phase', '1', '--plan', '1-01').status, 1);
  assert.ok(fs.existsSync(wtPath('1-01')) && branchExists('1-01') && rows().length === 1);
  assert.strictEqual(gsd('worktree', 'remove', '--phase', '1', '--plan', '1-01', '--force').json.removed, true);
  assert.ok(!fs.existsSync(wtPath('1-01')) && !branchExists('1-01') && rows().length === 0);
  assert.strictEqual(gsd('worktree', 'remove', '--phase', '1', '--plan', '1-01').json.removed, false);
});

test('overlapping plans never reach the worktree step', () => {
  plan('c.md', 3, 'src/a.js');
  assert.strictEqual(gsd('plan', 'overlap', 'a.md', 'c.md').status, 1);
});
