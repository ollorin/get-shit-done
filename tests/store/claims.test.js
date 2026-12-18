'use strict';
// Local phase claims through the real CLI: a temp git repo per test, no remote.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeProject, gsd, writeEvidence, completePhaseLikeWorkflow } = require('../helpers/roadmap-fixture.js');
const store = require('../../get-shit-done/bin/state-store.js');
const { writeClaim, readClaims } = require('../../get-shit-done/bin/phase-claims.js');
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

test('a malformed claim row is not a claim: the phase is offered and nothing throws', () => {
  const dir = makeProject(PHASES);
  withDb(dir, (db) => db.prepare("INSERT INTO kv (key, value) VALUES ('claim:1', 'not json')").run());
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
