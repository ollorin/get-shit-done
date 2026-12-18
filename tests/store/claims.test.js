'use strict';
// Local phase claims through the real CLI: a temp git repo per test, no remote.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, spawn, spawnSync } = require('child_process');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeProject, gsd, writeEvidence, completePhaseLikeWorkflow } = require('../helpers/roadmap-fixture.js');
const store = require('../../get-shit-done/bin/state-store.js');
const phaseClaims = require('../../get-shit-done/bin/phase-claims.js');
const { writeClaim, readClaims } = phaseClaims;
const { getHistory } = require('../../get-shit-done/bin/execution-log.js');
const TOOLS = path.resolve(__dirname, '../../get-shit-done/bin/gsd-tools.js');

const PHASES = [
  { n: '1', name: 'one' },
  { n: '2', name: 'two', deps: 'Phase 1' },
  { n: '3', name: 'three' },
];
const NO_EMAIL_ENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf-8' }).trim();
const commits = (dir) => Number(git(dir, 'rev-list', '--count', 'HEAD'));
const starts = (dir, phase) => getHistory(dir).filter((e) => e.type === 'phase_start' && String(e.phase) === phase).length;

// Reads or writes one kv row through the store, as the CLI does.
function withDb(dir, fn) {
  const db = store.openStore(dir);
  try { return store.tx(db, () => fn(db)); } finally { db.close(); }
}
const kvValue = (dir, key) => withDb(dir, (db) => {
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : null;
});

test('roadmap next --start claims the started phase under the git email and commits once', () => {
  const dir = makeProject(PHASES, { parallel: { max_phases: 1 } });
  gsd(dir, ['roadmap', 'next']);
  const before = commits(dir);
  const r = gsd(dir, ['roadmap', 'next', '--start']);
  assert.equal(r.rc, 0);
  assert.equal(r.json.claim.phases[0].reason, 'committed');
  assert.equal(kvValue(dir, 'claim:1').owner, 'gsd-test@example.com');
  assert.equal(commits(dir), before + 1);
  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'chore(gsd): claim phase 1');
  assert.match(git(dir, 'show', 'HEAD:.planning/state/kv.jsonl'), /claim:1/);
});

test('a repeat start writes and commits nothing', () => {
  const dir = makeProject(PHASES);
  gsd(dir, ['roadmap', 'next', '--start']);
  const count = commits(dir);
  const rev = withDb(dir, (db) => db.prepare("SELECT rev FROM kv WHERE key = 'claim:1'").get().rev);
  const again = gsd(dir, ['roadmap', 'next', '--start']);
  assert.equal(again.rc, 0);
  assert.equal(again.json.claim, undefined);
  assert.equal(commits(dir), count);
  assert.equal(withDb(dir, (db) => db.prepare("SELECT rev FROM kv WHERE key = 'claim:1'").get().rev), rev);
  assert.equal(starts(dir, '1'), 1);
});

test('a phase claimed by another owner is not offered; the probe names the owner and writes nothing', () => {
  const dir = makeProject(PHASES);
  gsd(dir, ['roadmap', 'next']);
  withDb(dir, (db) => writeClaim(db, '1', 'b@t', '2026-12-18T00:00:00.000Z'));
  const dump = fs.readFileSync(path.join(dir, '.planning', 'state', 'kv.jsonl'), 'utf-8');
  const r = gsd(dir, ['roadmap', 'next']);
  assert.equal(r.json.phase, '3');
  assert.deepEqual(r.json.claimed, [{ phase: '1', owner: 'b@t' }]);
  assert.equal(fs.readFileSync(path.join(dir, '.planning', 'state', 'kv.jsonl'), 'utf-8'), dump);
  const free = makeProject(PHASES);
  assert.equal(gsd(free, ['roadmap', 'next']).json.phase, '1');
});

test('no git user.email: no claim, one stderr line, the phase still starts', () => {
  const dir = makeProject(PHASES);
  git(dir, 'config', '--unset', 'user.email');
  const count = commits(dir);
  const r = spawnSync(process.execPath, [TOOLS, 'roadmap', 'next', '--start', '--raw'], { cwd: dir, encoding: 'utf-8', env: { ...process.env, GSD_LEGACY: '1', ...NO_EMAIL_ENV } });
  assert.equal(r.status, 0, r.stderr);
  const json = JSON.parse(r.stdout);
  assert.deepEqual(json.claim, { status: 'skipped', reason: 'no_git_user_email' });
  assert.match(r.stderr, /no git user\.email/);
  assert.equal(commits(dir), count);
  assert.equal(kvValue(dir, 'claim:1'), null);
  assert.equal(json.phase, '1');
  assert.equal(starts(dir, '1'), 1);
});

test('commit_docs false writes the claim row and commits nothing', () => {
  const dir = makeProject(PHASES, { commit_docs: false });
  const count = commits(dir);
  const r = gsd(dir, ['roadmap', 'next', '--start']);
  assert.equal(r.json.claim.phases[0].reason, 'commit_skipped');
  assert.equal(kvValue(dir, 'claim:1').owner, 'gsd-test@example.com');
  assert.equal(commits(dir), count);
});

test('a malformed claim row (not JSON, or a non-string owner) is not a claim: the phase is offered and nothing throws', () => {
  const dir = makeProject(PHASES);
  withDb(dir, (db) => {
    db.prepare("INSERT INTO kv (key, value) VALUES ('claim:1', 'not json')").run();
    db.prepare("INSERT INTO kv (key, value) VALUES ('claim:3', ?)").run(JSON.stringify({ owner: 42, since: 'x' }));
  });
  const r = gsd(dir, ['roadmap', 'next']);
  assert.equal(r.rc, 0);
  assert.equal(r.json.phase, '1');
  assert.equal(withDb(dir, (db) => readClaims(db).size), 0);
});

test('a complete record ends the claim with reason complete and keeps it for a deferral', () => {
  const dir = makeProject(PHASES);
  gsd(dir, ['roadmap', 'next', '--start']);
  const deferred = gsd(dir, ['roadmap', 'record', '--phase', '1', '--result', '{"status":"completed_with_deferrals","deferred":[]}']);
  assert.equal(deferred.json.action, 'spawn_deferred');
  assert.equal(kvValue(dir, 'claim:1').owner, 'gsd-test@example.com');
  writeEvidence(dir, 1);
  completePhaseLikeWorkflow(dir, 1);
  const rec = gsd(dir, ['roadmap', 'record', '--phase', '1', '--result', '{"status":"completed"}']);
  assert.equal(rec.json.action, 'complete');
  assert.deepEqual([kvValue(dir, 'claim:1').owner, kvValue(dir, 'claim:1').reason], [null, 'complete']);
});

test('a park record ends the claim with reason park', () => {
  const dir = makeProject(PHASES);
  gsd(dir, ['roadmap', 'next', '--start']);
  const rec = gsd(dir, ['roadmap', 'record', '--phase', '1', '--result', '{"status":"blocked","reason":"x"}']);
  assert.equal(rec.json.action, 'park');
  assert.deepEqual([kvValue(dir, 'claim:1').owner, kvValue(dir, 'claim:1').reason], [null, 'park']);
});

test('a fail record ends the claim with reason fail', () => {
  const dir = makeProject(PHASES);
  gsd(dir, ['roadmap', 'next', '--start']);
  const failed = '{"status":"failed","error":"boom"}';
  const actions = Array.from({ length: 8 }, () => gsd(dir, ['roadmap', 'record', '--phase', '1', '--result', failed]).json.action);
  assert.ok(actions.includes('fail'), actions.join());
  assert.deepEqual([kvValue(dir, 'claim:1').owner, kvValue(dir, 'claim:1').reason], [null, 'fail']);
});

test('roadmap release frees a stale claim, names who released it, and is idempotent', () => {
  const dir = makeProject(PHASES);
  gsd(dir, ['roadmap', 'next']);
  withDb(dir, (db) => writeClaim(db, '1', 'b@t', '2026-12-18T00:00:00.000Z'));
  const count = commits(dir);
  const first = gsd(dir, ['roadmap', 'release', '1']);
  assert.equal(first.rc, 0);
  assert.deepEqual([first.json.released, first.json.was, first.json.by], [true, 'b@t', 'gsd-test@example.com']);
  assert.deepEqual([kvValue(dir, 'claim:1').owner, kvValue(dir, 'claim:1').was, kvValue(dir, 'claim:1').by], [null, 'b@t', 'gsd-test@example.com']);
  assert.equal(commits(dir), count + 1);
  const released = getHistory(dir).filter((e) => e.type === 'claim_released');
  assert.deepEqual(released.map((e) => [e.phase, e.owner, e.by]), [['1', 'b@t', 'gsd-test@example.com']]);
  assert.equal(gsd(dir, ['roadmap', 'next']).json.phase, '1');
  const again = gsd(dir, ['roadmap', 'release', '1']);
  assert.deepEqual([again.rc, again.json.released, again.json.reason], [0, false, 'no_claim']);
  assert.equal(commits(dir), count + 1);
  assert.equal(getHistory(dir).filter((e) => e.type === 'claim_released').length, 1);
});

test('roadmap release refuses an unknown phase and a missing git email, writing nothing', () => {
  const dir = makeProject(PHASES);
  gsd(dir, ['roadmap', 'next']);
  withDb(dir, (db) => writeClaim(db, '1', 'b@t', '2026-12-18T00:00:00.000Z'));
  const dump = fs.readFileSync(path.join(dir, '.planning', 'state', 'kv.jsonl'), 'utf-8');
  const unknown = gsd(dir, ['roadmap', 'release', '99']);
  assert.notEqual(unknown.rc, 0);
  assert.match(unknown.err, /unknown phase 99/);
  git(dir, 'config', '--unset', 'user.email');
  const noEmail = gsd(dir, ['roadmap', 'release', '1'], NO_EMAIL_ENV);
  assert.notEqual(noEmail.rc, 0);
  assert.match(noEmail.err, /user\.email/);
  assert.equal(fs.readFileSync(path.join(dir, '.planning', 'state', 'kv.jsonl'), 'utf-8'), dump);
});

// ---- remote race (A-12): every remote is a temp bare repo; no test pushes anywhere else ----

const INDEP = [{ n: '1', name: 'one' }, { n: '2', name: 'two' }, { n: '3', name: 'three' }];
const ONE_AT_A_TIME = { parallel: { max_phases: 1 } };

// A project whose state is committed and pushed (-u) to a fresh bare remote.
function sharedProject(extra = () => {}, options = {}) {
  const base = makeProject(INDEP, { ...ONE_AT_A_TIME, git: { base_branch: 'trunk' }, ...options });
  extra(base);
  gsd(base, ['roadmap', 'next']);
  git(base, 'add', '-A');
  git(base, 'commit', '-q', '-m', 'state');
  const remote = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-claim-remote-')), 'r.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git(base, 'remote', 'add', 'origin', remote);
  git(base, 'push', '-q', '-u', 'origin', 'HEAD');
  return { base, remote };
}

function cloneOf(remote, email) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-claim-clone-')), 'c');
  execFileSync('git', ['clone', '-q', remote, dir]);
  git(dir, 'config', 'user.email', email);
  git(dir, 'config', 'user.name', 'GSD Test');
  return dir;
}

const remoteOwners = (remote, ref = 'HEAD') => Object.fromEntries(
  git(remote, 'show', `${ref}:.planning/state/kv.jsonl`).split('\n').map((l) => JSON.parse(l))
    .filter((r) => r.key.startsWith('claim:')).map((r) => [r.key, JSON.parse(r.value).owner]),
);

// Async CLI run, so two runs can race on the remote.
const runAsync = (dir, args) => new Promise((resolve) => {
  const p = spawn(process.execPath, [TOOLS, ...args, '--raw'], { cwd: dir, env: { ...process.env, GSD_LEGACY: '1' } });
  let out = '';
  let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (status) => resolve({ status, err, json: JSON.parse(out) }));
});

test('two clones race for phase 1: the first push wins, the loser takes phase 2', () => {
  const { remote } = sharedProject();
  const A = cloneOf(remote, 'a@t');
  const B = cloneOf(remote, 'b@t');
  const a = gsd(A, ['roadmap', 'next', '--start']);
  assert.deepEqual(a.json.claim.phases.map((p) => [p.phase, p.status]), [['1', 'pushed']]);
  const b = gsd(B, ['roadmap', 'next', '--start']);
  assert.deepEqual(b.json.claim.phases.map((p) => [p.phase, p.status, p.owner]), [['1', 'lost', 'a@t'], ['2', 'pushed', 'b@t']]);
  assert.equal(b.json.phase, '2');
  assert.deepEqual([starts(B, '1'), starts(B, '2')], [0, 1]);
  assert.deepEqual(remoteOwners(remote), { 'claim:1': 'a@t', 'claim:2': 'b@t' });
  git(A, 'commit', '-q', '-am', 'events');
  git(A, 'pull', '-q', '--no-rebase', '--no-edit');
  assert.equal(withDb(A, (db) => store.listConflicts(db).length), 0);
});

test('two runs start at once: exactly one owns phase 1 and the other takes phase 2', async () => {
  const { remote } = sharedProject();
  const A = cloneOf(remote, 'a@t');
  const B = cloneOf(remote, 'b@t');
  const [x, y] = await Promise.all([runAsync(A, ['roadmap', 'next', '--start']), runAsync(B, ['roadmap', 'next', '--start'])]);
  const first = (r) => r.json.claim.phases.find((p) => p.phase === '1').status;
  const [winner, loser] = first(x) === 'pushed' ? [x, y] : [y, x];
  assert.deepEqual([first(x), first(y)].sort(), ['lost', 'pushed']);
  assert.deepEqual(loser.json.claim.phases.filter((p) => p.phase === '2').map((p) => p.status), ['pushed']);
  assert.equal(Object.keys(remoteOwners(remote)).length, 2);
  assert.equal(winner.json.claim.phases.length, 1);
});

test('a stale claim is released by another clone and the next start claims it', () => {
  const { remote } = sharedProject();
  const A = cloneOf(remote, 'a@t');
  assert.equal(gsd(A, ['roadmap', 'next', '--start']).json.claim.phases[0].status, 'pushed');
  const B = cloneOf(remote, 'b@t');
  assert.equal(gsd(B, ['roadmap', 'release', '1']).json.released, true);
  git(B, 'push', '-q', 'origin', 'HEAD');
  git(A, 'commit', '-q', '-am', 'events');
  git(A, 'pull', '-q', '--no-rebase', '--no-edit');
  assert.deepEqual([kvValue(A, 'claim:1').owner, kvValue(A, 'claim:1').by], [null, 'b@t']);
  const again = gsd(B, ['roadmap', 'next', '--start']);
  assert.deepEqual(again.json.claim.phases.map((p) => [p.phase, p.status]), [['1', 'pushed']]);
});

test('no remote: the claim is local, no stderr notice, the phase still starts', () => {
  const dir = makeProject(PHASES);
  const r = spawnSync(process.execPath, [TOOLS, 'roadmap', 'next', '--start', '--raw'], { cwd: dir, encoding: 'utf-8', env: { ...process.env, GSD_LEGACY: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).claim.phases[0], { phase: '1', owner: 'gsd-test@example.com', status: 'local', reason: 'committed', push: 'no_remote' });
  assert.equal(r.stderr, '');
  assert.equal(starts(dir, '1'), 1);
});

test('unreachable remote: one push, the claim stays local, the phase starts, no retry loop', () => {
  const { base: dir } = sharedProject();
  git(dir, 'remote', 'set-url', 'origin', '/nonexistent/r.git');
  const trace = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-claim-trace-')), 'trace.txt');
  const r = spawnSync(process.execPath, [TOOLS, 'roadmap', 'next', '--start', '--raw'], { cwd: dir, encoding: 'utf-8', env: { ...process.env, GSD_LEGACY: '1', GIT_TRACE: trace } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).claim.phases[0].push, 'unreachable');
  assert.equal(r.stderr.trim().split('\n').length, 1);
  const pushes = fs.readFileSync(trace, 'utf-8').split('\n').filter((l) => /built-in: git push/.test(l)).length;
  assert.equal(pushes, 1);
  assert.equal(starts(dir, '1'), 1);
});

test('a hanging remote times out under the deadline: local/timeout, the phase still starts', () => {
  const { base } = sharedProject();
  git(base, 'remote', 'set-url', 'origin', 'ssh://claims.invalid/r.git');
  const env = process.env.GIT_SSH_COMMAND;
  process.env.GIT_SSH_COMMAND = 'sh -c "sleep 5" --';
  const dir = base;
  const t0 = Date.now();
  try {
    const result = phaseClaims.takeClaims(dir, ['1'], 'gsd-test@example.com', {
      tx: (fn) => withDb(dir, fn),
      commit: (msg) => phaseClaims.commitState(dir, msg),
      at: '2026-12-18T00:00:00.000Z',
      deadlineMs: 500,
      baseBranch: 'trunk',
    });
    assert.deepEqual(result.phases[0], { phase: '1', owner: 'gsd-test@example.com', status: 'local', reason: 'committed', push: 'timeout' });
    assert.ok(Date.now() - t0 < 3000);
  } finally {
    if (env === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = env;
  }
});

test('a pull that conflicts outside the state files is aborted: the claim stays local, no merge is left behind', () => {
  const { remote } = sharedProject((d) => fs.writeFileSync(path.join(d, 'notes.txt'), 'base\n'));
  const A = cloneOf(remote, 'a@t');
  const B = cloneOf(remote, 'b@t');
  fs.writeFileSync(path.join(B, 'notes.txt'), 'from b\n');
  git(B, 'commit', '-q', '-am', 'b notes');
  git(B, 'push', '-q', 'origin', 'HEAD');
  fs.writeFileSync(path.join(A, 'notes.txt'), 'from a\n');
  git(A, 'commit', '-q', '-am', 'a notes');
  const r = spawnSync(process.execPath, [TOOLS, 'roadmap', 'next', '--start', '--raw'], { cwd: A, encoding: 'utf-8', env: { ...process.env, GSD_LEGACY: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).claim.phases[0].push, 'pull_failed');
  assert.notEqual(spawnSync('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { cwd: A }).status, 0);
  assert.equal(starts(A, '1'), 1);
});

test('a run branch with no upstream pushes its claim with -u; the second clone on the same fresh branch loses the race', () => {
  const { remote } = sharedProject();
  const A = cloneOf(remote, 'a@t');
  const B = cloneOf(remote, 'b@t');
  git(A, 'checkout', '-q', '-b', 'run');
  git(B, 'checkout', '-q', '-b', 'run');
  const a = gsd(A, ['roadmap', 'next', '--start']);
  assert.deepEqual(a.json.claim.phases.map((p) => [p.phase, p.status, p.push]), [['1', 'pushed', 'pushed']]);
  assert.deepEqual(remoteOwners(remote, 'run'), { 'claim:1': 'a@t' });
  const b = gsd(B, ['roadmap', 'next', '--start']);
  assert.deepEqual(b.json.claim.phases.map((p) => [p.phase, p.status, p.owner]), [['1', 'lost', 'a@t'], ['2', 'pushed', 'b@t']]);
  assert.equal(git(B, 'rev-parse', '--abbrev-ref', '@{u}'), 'origin/run');
  assert.deepEqual(remoteOwners(remote, 'run'), { 'claim:1': 'a@t', 'claim:2': 'b@t' });
});

test('a claim whose commit was skipped is local, reported once, and never reaches the remote', () => {
  const { remote } = sharedProject(() => {}, { commit_docs: false });
  const A = cloneOf(remote, 'a@t');
  const r = spawnSync(process.execPath, [TOOLS, 'roadmap', 'next', '--start', '--raw'], { cwd: A, encoding: 'utf-8', env: { ...process.env, GSD_LEGACY: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).claim.phases[0], { phase: '1', owner: 'a@t', status: 'local', reason: 'commit_skipped', push: 'commit_skipped' });
  assert.equal(r.stderr.trim().split('\n').length, 1);
  assert.deepEqual(remoteOwners(remote), {});
});

test('a pull that brings a completion of the phase re-decides: the stale clone does not start it again', () => {
  const { remote } = sharedProject((d) => {
    fs.mkdirSync(path.join(d, '.planning', 'phases'), { recursive: true });
    fs.writeFileSync(path.join(d, '.planning', 'phases', '.gitkeep'), '');
  });
  const A = cloneOf(remote, 'a@t');
  const B = cloneOf(remote, 'b@t');
  gsd(A, ['roadmap', 'next', '--start']);
  writeEvidence(A, 1);
  completePhaseLikeWorkflow(A, 1);
  const rec = gsd(A, ['roadmap', 'record', '--phase', '1', '--result', '{"status":"completed"}']);
  assert.equal(rec.json.action, 'complete');
  assert.equal(rec.json.claim.push, 'pushed', 'recording the completion publishes the ended claim');
  assert.equal(remoteOwners(remote)['claim:1'], null);
  const b = gsd(B, ['roadmap', 'next', '--start']);
  assert.equal(b.rc, 0);
  assert.equal(b.json.phase, '2');
  assert.equal(starts(B, '1'), 1, 'only the start A already logged');
  assert.deepEqual(b.json.claim.phases.map((p) => [p.phase, p.status, p.owner]), [['1', 'lost', null], ['2', 'pushed', 'b@t']]);
  assert.equal(remoteOwners(remote)['claim:1'], null);
  assert.equal(kvValue(B, 'claim:1').reason, 'complete');
});

test('a pull that brings a competing version of our claim (an upstream release) keeps ours and leaves no conflict', () => {
  const { remote } = sharedProject();
  const C = cloneOf(remote, 'c@t');
  const A = cloneOf(remote, 'a@t');
  const B = cloneOf(remote, 'b@t');
  gsd(A, ['roadmap', 'next', '--start']);
  git(B, 'pull', '-q', '--no-rebase', '--no-edit');
  assert.equal(gsd(B, ['roadmap', 'release', '1']).json.released, true);
  git(B, 'push', '-q', 'origin', 'HEAD');
  const c = gsd(C, ['roadmap', 'next', '--start']);
  assert.deepEqual(c.json.claim.phases.map((p) => [p.phase, p.status, p.owner]), [['1', 'pushed', 'c@t']]);
  assert.equal(kvValue(C, 'claim:1').owner, 'c@t');
  assert.equal(remoteOwners(remote)['claim:1'], 'c@t');
  assert.equal(withDb(C, (db) => store.listConflicts(db).filter((x) => x.key === 'claim:1').length), 0);
});

const dumpPath = (dir) => path.join(dir, '.planning', 'state', 'kv.jsonl');
const claimLine = (dir) => fs.readFileSync(dumpPath(dir), 'utf-8').split('\n').find((l) => l.startsWith('{"key":"claim:1"') || JSON.parse(l || '{}').key === 'claim:1');

test('an upstream dump with the superseded claim line first: the stale clone loses and takes the next phase', () => {
  const { remote } = sharedProject();
  const A = cloneOf(remote, 'a@t');
  const B = cloneOf(remote, 'b@t');
  gsd(A, ['roadmap', 'next', '--start']);
  assert.equal(gsd(A, ['roadmap', 'release', '1']).json.released, true);
  const released = claimLine(A);
  assert.equal(JSON.parse(JSON.parse(released).value).owner, null);
  gsd(A, ['roadmap', 'next', '--start']);
  const head = claimLine(A);
  assert.notEqual(head, released);
  const rest = fs.readFileSync(dumpPath(A), 'utf-8').split('\n').filter((l) => l && l !== head);
  fs.writeFileSync(dumpPath(A), `${[released, ...rest, head].join('\n')}\n`);
  git(A, 'add', '-A');
  git(A, 'commit', '-q', '-m', 'merge without gsd: superseded line first');
  git(A, 'push', '-q', 'origin', 'HEAD');
  const b = gsd(B, ['roadmap', 'next', '--start']);
  assert.deepEqual(b.json.claim.phases.map((p) => [p.phase, p.status, p.owner]), [['1', 'lost', 'a@t'], ['2', 'pushed', 'b@t']]);
  assert.equal(remoteOwners(remote)['claim:1'], 'a@t');
});

test('HEAD on the base branch: the claim is local (base_branch), one notice, nothing pushed', () => {
  const { remote } = sharedProject((d) => git(d, 'checkout', '-q', '-b', 'trunk'), { git: { base_branch: 'trunk' } });
  const before = git(remote, 'rev-parse', 'trunk');
  const A = cloneOf(remote, 'a@t');
  git(A, 'checkout', '-q', 'trunk');
  const r = spawnSync(process.execPath, [TOOLS, 'roadmap', 'next', '--start', '--raw'], { cwd: A, encoding: 'utf-8', env: { ...process.env, GSD_LEGACY: '1' } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).claim.phases[0], { phase: '1', owner: 'a@t', status: 'local', reason: 'committed', push: 'base_branch' });
  assert.equal(r.stderr.trim().split('\n').length, 1);
  assert.equal(git(remote, 'rev-parse', 'trunk'), before);
});
