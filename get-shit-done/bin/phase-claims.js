'use strict';

// Phase claims: kv row `claim:<phase>` = { owner, since } while held, and { owner: null, was, by, reason, at } once ended.
// The pure readers and writers take a store handle; the git calls are the only I/O, each with a deadline.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { STATE_BACKUP_PATHS, resolveConflict, listConflicts, newestVersion } = require('./state-store.js');

const DEADLINE_MS = 20000;
const CLAIM_PREFIX = 'claim:';
const CLAIMS_FILE = '.planning/state/kv.jsonl';
// `git push --porcelain` prints one `! [rejected]` or `! [remote rejected]` ref line on stdout for a refused ref, whatever the locale.
const REJECTED_LINE = /^!.*rejected\]/m;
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

// A git runner bound to one directory and one deadline: every call returns { ok, stdout, stderr, timedOut }.
const gitIn = (cwd, deadlineMs = DEADLINE_MS) => (args) => {
  try {
    const stdout = execFileSync('git', args, {
      cwd, stdio: 'pipe', encoding: 'utf-8', timeout: deadlineMs, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: true, stdout: stdout.trim(), stderr: '', timedOut: false };
  } catch (e) {
    return { ok: false, stdout: String(e.stdout ?? ''), stderr: String(e.stderr ?? ''), timedOut: e.code === 'ETIMEDOUT' };
  }
};

function gitUserEmail(cwd) {
  const r = gitIn(cwd)(['config', 'user.email']);
  return r.ok && r.stdout.length > 0 ? r.stdout : null;
}

// Commits only the state paths that exist; fixed codes name the outcome.
function commitState(cwd, message) {
  const git = gitIn(cwd);
  const paths = STATE_BACKUP_PATHS.filter((p) => fs.existsSync(path.join(cwd, p)));
  if (paths.length === 0) return { ok: false, reason: 'nothing_to_commit' };
  if (!git(['add', '--', ...paths]).ok) return { ok: false, reason: 'commit_failed' };
  // `git diff --cached --quiet` exits 0 when nothing is staged for these paths.
  if (git(['diff', '--cached', '--quiet', '--', ...paths]).ok) return { ok: false, reason: 'nothing_to_commit' };
  return git(['commit', '-q', '-m', message, '--', ...paths]).ok
    ? { ok: true }
    : { ok: false, reason: 'commit_failed' };
}

const pushOutcome = (r) => (r.ok ? 'pushed' : r.timedOut ? 'timeout' : REJECTED_LINE.test(r.stdout) ? 'rejected' : 'unreachable');

// A branch without an upstream is pushed with -u (the one remote, else origin). A refused first push sets the upstream
// from a fetch, so the caller's pull path can merge what the remote holds.
function pushNewBranch(git, remotes) {
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!branch.ok || branch.stdout === 'HEAD') return { status: 'no_upstream' };
  const remote = remotes.length === 1 ? remotes[0] : 'origin';
  const outcome = pushOutcome(git(['push', '-u', '--porcelain', remote, 'HEAD']));
  if (outcome !== 'rejected') return { status: outcome };
  const tracked = git(['fetch', remote, branch.stdout]).ok && git(['branch', '--set-upstream-to', `${remote}/${branch.stdout}`]).ok;
  return { status: tracked ? 'rejected' : 'unreachable' };
}

// One `git push` under a deadline. A refused push (the upstream moved) is `rejected`; a hang is `timeout`.
function pushClaim(cwd, { deadlineMs, baseBranch = null } = {}) {
  const git = gitIn(cwd, deadlineMs);
  const remotes = git(['remote']).stdout.split('\n').filter(Boolean);
  if (remotes.length === 0) return { status: 'no_remote' };
  const head = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (head.ok && (head.stdout === baseBranch || (baseBranch === null && (head.stdout === 'main' || head.stdout === 'master')))) return { status: 'base_branch' };
  if (!git(['rev-parse', '--abbrev-ref', '@{u}']).ok) return pushNewBranch(git, remotes);
  return { status: pushOutcome(git(['push', '--porcelain'])) };
}

// A failed pull is aborted, so no merge is left in progress.
function pullUpstream(git) {
  if (git(['pull', '--no-rebase', '--no-edit']).ok) return { ok: true };
  if (git(['rev-parse', '-q', '--verify', 'MERGE_HEAD']).ok) git(['merge', '--abort']);
  return { ok: false };
}

// The claim the upstream holds for k, read from its pushed dump (never from the local store). Owner null when none.
function upstreamOwner(git, k) {
  const r = git(['show', `@{u}:${CLAIMS_FILE}`]);
  const row = r.ok ? newestVersion(r.stdout.split('\n').map(parseClaim).filter((x) => x && x.key === claimKey(k))) ?? undefined : undefined;
  const held = row ? parseClaim(row.value) : null;
  return { owner: typeof held?.owner === 'string' ? held.owner : null, since: held?.since ?? null, rev: row?.rev ?? '', reason: held?.reason ?? null };
}

// After a pull the store row of k holds `target`: a conflict on the key is resolved to the version it names (its rev, else the
// version owned by target.owner), and a row the import replaced is written again. A null owner (an ended claim) is never rewritten.
function settleClaim(db, k, target) {
  const conflict = listConflicts(db).find((c) => c.table === 'kv' && c.key === claimKey(k));
  const rev = target.rev ?? conflict?.versions.find((v) => parseClaim(v.row.value)?.owner === target.owner)?.rev;
  if (conflict && rev !== undefined) resolveConflict(db, 'kv', claimKey(k), rev);
  if (target.owner !== null && readClaims(db).get(k) !== target.owner) writeClaim(db, k, target.owner, target.since);
}

function settle(ks, me, reason, push, lost) {
  const phases = ks.map((k) => {
    const l = lost.find((x) => x.k === k);
    return l
      ? { phase: k, owner: l.up.owner, status: 'lost', reason: 'claimed_by_other', push: 'rejected' }
      : { phase: k, owner: me, status: push === 'pushed' ? 'pushed' : 'local', reason, push };
  });
  const local = phases.find((p) => p.status === 'local');
  const notice = local && local.push === 'base_branch'
    ? `phase ${local.phase} claim is local only (base_branch): the run is on the base branch, which a claim never pushes; gsd-tools roadmap release ${local.phase} frees it`
    : local && local.push !== 'no_remote'
    ? `phase ${local.phase} claim is local only (${local.push}): git push to publish it, or gsd-tools roadmap release ${local.phase} to free it`
    : null;
  return { phases, notice };
}

// Writes the claims (`tx`), commits them (`commit`), pushes. A refused push pulls: a key the upstream holds for
// someone else yields (`lost`), the settled claims are committed and the claim pushed once more. Each push and pull has a deadline.
function takeClaims(cwd, ks, me, { tx, commit, at, deadlineMs = DEADLINE_MS, baseBranch = null }) {
  const git = gitIn(cwd, deadlineMs);
  tx((db) => ks.forEach((k) => writeClaim(db, k, me, at)));
  const committed = commit(`chore(gsd): claim phase ${ks.join(', ')}`);
  const reason = committed.ok ? 'committed' : committed.reason;
  // Nothing was committed, so a push would publish nothing: report the claim as local.
  if (!committed.ok) return settle(ks, me, reason, reason, []);
  const first = pushClaim(cwd, { deadlineMs, baseBranch });
  if (first.status !== 'rejected') return settle(ks, me, reason, first.status, []);
  // Event lines appended after the last commit would make the pull refuse a dirty tree.
  commit('chore(gsd): state before claim pull');
  if (!pullUpstream(git).ok) return settle(ks, me, reason, 'pull_failed', []);
  // A key the upstream holds for someone else, or ended by a completion, is lost; every other claim stays ours.
  const lost = ks.flatMap((k) => {
    const up = upstreamOwner(git, k);
    return (up.owner !== null && up.owner !== me) || up.reason === 'complete' ? [{ k, up }] : [];
  });
  tx((db) => ks.forEach((k) => settleClaim(db, k, lost.find((l) => l.k === k)?.up ?? { owner: me, since: at, rev: null })));
  const yielded = commit(`chore(gsd): settle phase ${ks.join(', ')} claim after pull`);
  if (!yielded.ok && yielded.reason !== 'nothing_to_commit') return { ...settle(ks, me, reason, 'yield_failed', lost), pulled: true };
  const second = pushClaim(cwd, { deadlineMs, baseBranch });
  return { ...settle(ks, me, reason, second.status === 'rejected' ? 'second_rejected' : second.status, lost), pulled: true };
}

module.exports = { readClaims, writeClaim, endClaim, gitUserEmail, commitState, pushClaim, takeClaims };
