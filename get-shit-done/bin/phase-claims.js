'use strict';

// Phase claims: kv row `claim:<phase>` = { owner, since } while held, and { owner: null, was, by, reason, at } once ended.
// The pure readers and writers take a store handle; the git calls are the only I/O, each with a deadline.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { STATE_BACKUP_PATHS } = require('./state-store.js');

const DEADLINE_MS = 20000;
const CLAIM_PREFIX = 'claim:';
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
    return { ok: true, stdout: stdout.trim() };
  } catch {
    return { ok: false, stdout: '' };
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

module.exports = { DEADLINE_MS, claimKey, readClaims, writeClaim, endClaim, gitUserEmail, commitState };
