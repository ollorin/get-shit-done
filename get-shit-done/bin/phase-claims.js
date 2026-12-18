'use strict';

// Phase claims: kv row `claim:<phase>` = { owner, since } while held, and { owner: null, was, by, reason, at } once ended.
// The pure readers and writers take a store handle; the git calls are the only I/O, each with a deadline.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { STATE_BACKUP_PATHS, resolveConflict } = require('./state-store.js');

const DEADLINE_MS = 20000;
const CLAIM_PREFIX = 'claim:';
const CLAIMS_FILE = '.planning/state/kv.jsonl';
const REFUSED = /rejected|non-fast-forward|fetch first|cannot lock ref/;
const claimKey = (k) => `${CLAIM_PREFIX}${k}`;

const parseClaim = (raw) => {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};

// Phase key -> owner for every claim currently held. A malformed row is not a claim.
function readClaims(db) {
  const rows = db.prepare("SELECT key, value FROM kv WHERE key LIKE 'claim:%'").all();
  return new Map(rows.flatMap(({ key, value }) => {
    const v = parseClaim(value);
    return v && typeof v.owner === 'string' ? [[key.slice(CLAIM_PREFIX.length), v.owner]] : [];
  }));
}

function writeClaim(db, k, owner, at) {
  db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(claimKey(k), JSON.stringify({ owner, since: at }));
}

// Ends a held claim; a free or absent one is left untouched.
function endClaim(db, k, { by, reason, at }) {
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(claimKey(k));
  const held = row && parseClaim(row.value);
  if (!held || typeof held.owner !== 'string') return { ended: false };
  db.prepare('UPDATE kv SET value = ? WHERE key = ?')
    .run(JSON.stringify({ owner: null, was: held.owner, by: by ?? null, reason, at }), claimKey(k));
  return { ended: true, was: held.owner };
}

const git = (cwd, args, deadlineMs = DEADLINE_MS) => {
  try {
    const stdout = execFileSync('git', args, {
      cwd, stdio: 'pipe', encoding: 'utf-8', timeout: deadlineMs, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: true, stdout: stdout.trim(), stderr: '', timedOut: false };
  } catch (e) {
    return { ok: false, stdout: '', stderr: String(e.stderr ?? ''), timedOut: e.code === 'ETIMEDOUT' };
  }
};

function gitUserEmail(cwd, deadlineMs = DEADLINE_MS) {
  const r = git(cwd, ['config', 'user.email'], deadlineMs);
  return r.ok && r.stdout.length > 0 ? r.stdout : null;
}

// Commits only the state paths that exist; fixed codes name the outcome.
function commitState(cwd, message, deadlineMs = DEADLINE_MS) {
  const paths = STATE_BACKUP_PATHS.filter((p) => fs.existsSync(path.join(cwd, p)));
  if (paths.length === 0) return { ok: false, reason: 'nothing_to_commit' };
  if (!git(cwd, ['add', '--', ...paths], deadlineMs).ok) return { ok: false, reason: 'commit_failed' };
  // `git diff --cached --quiet` exits 0 when nothing is staged for these paths.
  if (git(cwd, ['diff', '--cached', '--quiet', '--', ...paths], deadlineMs).ok) return { ok: false, reason: 'nothing_to_commit' };
  return git(cwd, ['commit', '-q', '-m', message, '--', ...paths], deadlineMs).ok
    ? { ok: true }
    : { ok: false, reason: 'commit_failed' };
}

// One `git push` under a deadline. A refused push (the upstream moved) is `rejected`; a hang is `timeout`.
function pushClaim(cwd, { deadlineMs = DEADLINE_MS } = {}) {
  if (git(cwd, ['remote'], deadlineMs).stdout === '') return { status: 'no_remote' };
  if (!git(cwd, ['rev-parse', '--abbrev-ref', '@{u}'], deadlineMs).ok) return { status: 'no_upstream' };
  const r = git(cwd, ['push'], deadlineMs);
  if (r.ok) return { status: 'pushed' };
  if (r.timedOut) return { status: 'timeout' };
  return { status: REFUSED.test(r.stderr) ? 'rejected' : 'unreachable' };
}

// A failed pull is aborted, so no merge is left in progress.
function pullUpstream(cwd, { deadlineMs = DEADLINE_MS } = {}) {
  if (git(cwd, ['pull', '--no-rebase', '--no-edit'], deadlineMs).ok) return { ok: true };
  if (git(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], deadlineMs).ok) git(cwd, ['merge', '--abort'], deadlineMs);
  return { ok: false };
}

// The claim the upstream holds for k, read from its pushed dump (never from the local store). Owner null when none.
function upstreamOwner(cwd, k, { deadlineMs = DEADLINE_MS } = {}) {
  const r = git(cwd, ['show', `@{u}:${CLAIMS_FILE}`], deadlineMs);
  const row = r.ok ? r.stdout.split('\n').map(parseClaim).find((x) => x && x.key === claimKey(k)) : undefined;
  const held = row ? parseClaim(row.value) : null;
  return { owner: typeof held?.owner === 'string' ? held.owner : null, since: held?.since ?? null, rev: row?.rev ?? '' };
}

// The store keeps the upstream head for a key it holds a conflict on; with no conflict, the upstream owner is written.
function yieldClaim(db, k, up) {
  if (!resolveConflict(db, 'kv', claimKey(k), up.rev).error) return;
  if (readClaims(db).get(k) !== up.owner) writeClaim(db, k, up.owner, up.since);
}

function settle(ks, me, reason, push, lost) {
  const phases = ks.map((k) => {
    const l = lost.find((x) => x.k === k);
    return l
      ? { phase: k, owner: l.up.owner, status: 'lost', reason: 'claimed_by_other', push: 'rejected' }
      : { phase: k, owner: me, status: push === 'pushed' ? 'pushed' : 'local', reason, push };
  });
  const local = phases.find((p) => p.status === 'local');
  const notice = local
    ? `phase ${local.phase} claim is local only (${local.push}): git push to publish it, or gsd-tools roadmap release ${local.phase} to free it`
    : null;
  return { phases, notice };
}

// Writes the claims (`tx`), commits them (`commit`), pushes. A refused push pulls: a key the upstream holds for
// someone else yields (`lost`), the yield is committed and the claim pushed once more. Each push and pull has a deadline.
function takeClaims(cwd, ks, me, { tx, commit, at, deadlineMs = DEADLINE_MS }) {
  tx((db) => ks.forEach((k) => writeClaim(db, k, me, at)));
  const committed = commit(`chore(gsd): claim phase ${ks.join(', ')}`);
  const reason = committed.ok ? 'committed' : committed.reason;
  const first = pushClaim(cwd, { deadlineMs });
  if (first.status !== 'rejected') return settle(ks, me, reason, first.status, []);
  // Event lines appended after the last commit would make the pull refuse a dirty tree.
  commit('chore(gsd): state before claim pull');
  if (!pullUpstream(cwd, { deadlineMs }).ok) return settle(ks, me, reason, 'pull_failed', []);
  const lost = ks.flatMap((k) => {
    const up = upstreamOwner(cwd, k, { deadlineMs });
    return up.owner !== null && up.owner !== me ? [{ k, up }] : [];
  });
  if (lost.length > 0) {
    tx((db) => lost.forEach(({ k, up }) => yieldClaim(db, k, up)));
    const yielded = commit(`chore(gsd): yield phase ${lost.map((l) => l.k).join(', ')} claim`);
    if (!yielded.ok && yielded.reason !== 'nothing_to_commit') return settle(ks, me, reason, 'yield_failed', lost);
  }
  const second = pushClaim(cwd, { deadlineMs });
  return settle(ks, me, reason, second.status === 'rejected' ? 'second_rejected' : second.status, lost);
}

module.exports = {
  DEADLINE_MS, claimKey, readClaims, writeClaim, endClaim, gitUserEmail, commitState, pushClaim, pullUpstream, upstreamOwner, takeClaims,
};
