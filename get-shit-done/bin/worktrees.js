'use strict';
// Registry of every worktree GSD creates (store table `worktrees`). `git(args, dir)` returns { status, stdout, stderr }.
// Orphan = owner recorded and gone (same LIMITS as dispatch leases); a row with no owner is never reaped.
const fs = require('fs');
const path = require('path');
const { ownerOf, detectOwner, ownerGone } = require('./dispatch-lease.js');

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const firstLine = (r) => (r.stderr || r.stdout || '').split('\n')[0].trim() || `git exited ${r.status}`;
const label = (r) => `${r.path} (${r.phase_id}${r.plan_id ? `/${r.plan_id}` : ''})`;
const isOrphan = (r) => r.owner_pid !== null && ownerGone({ pid: r.owner_pid, start: r.owner_start });
const rowsOf = (db) => db.prepare('SELECT * FROM worktrees ORDER BY created_at, path').all();
const info = (r) => ({ path: r.path, branch: r.branch, phase: r.phase_id, plan: r.plan_id });
// Run events are dumped into git: they name the lane, never the machine path.
const eventOf = (type, { path: _path, ...lane }) => ({ type, ...lane });

// Written by every store write from the shared store, so they never make a lane dirty.
const STORE_GENERATED = ['.planning/state', '.planning/STATE.md', '.planning/ROADMAP.md', '.planning/DECISIONS.md'];
const notGenerated = ['.', ...STORE_GENERATED.map((p) => `:(exclude)${p}`)];

// dirty (or unreadable) beats unmerged; a missing directory holds no uncommitted work; an unresolvable base is unmerged.
function unsafeReason({ db, git, cwd }, row) {
  if (rowsOf(db).some((r) => r.path.startsWith(row.path + path.sep))) return 'contains_worktree';
  if (fs.existsSync(row.path)) {
    const s = git(['status', '--porcelain', '--', ...notGenerated], row.path);
    if (s.status !== 0 || s.stdout.trim() !== '') return 'dirty';
  }
  return git(['merge-base', '--is-ancestor', row.branch, row.base], cwd).status === 0 ? null : 'unmerged';
}

const branchExists = ({ git, cwd }, branch) => git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], cwd).status === 0;

function drop(ctx, row) {
  const { db, git, cwd } = ctx;
  const rm = fs.existsSync(row.path) ? git(['worktree', 'remove', '--force', row.path], cwd) : git(['worktree', 'prune'], cwd);
  if (rm.status !== 0) return { error: `worktree remove failed: ${firstLine(rm)}` };
  const br = branchExists(ctx, row.branch) ? git(['branch', '-D', row.branch], cwd) : { status: 0 };
  if (br.status !== 0) return { error: `worktree remove failed: ${firstLine(br)}` };
  db.prepare('DELETE FROM worktrees WHERE path = ?').run(row.path);
  return { ok: true };
}

function add(ctx, { phase, plan, lease, ownerPid }) {
  const { db, git, cwd } = ctx;
  if (!NAME_RE.test(phase || '')) return { error: 'worktree add: --phase required' };
  if (plan !== undefined && !NAME_RE.test(plan)) return { error: 'worktree add: --plan must be a plain id such as 65-02' };
  const owner = ownerPid ? ownerOf(ownerPid) : detectOwner();
  if (ownerPid && !owner) return { error: `worktree add: --owner-pid ${ownerPid} is not a running process` };
  const key = plan ? `${phase}-${plan}` : phase;
  const branch = `wt/${key}`;
  fs.mkdirSync(path.join(cwd, '.tmp'), { recursive: true });
  const wtPath = path.join(fs.realpathSync(path.join(cwd, '.tmp')), `wt-${key}`);
  const rows = rowsOf(db);
  const orphans = rows.filter((r) => r.path !== wtPath && isOrphan(r));
  if (orphans.length > 0) return { error: `worktree add refused: orphan worktree(s) ${orphans.map(label).join(', ')}; run gsd-tools worktree reap, or rerun that plan` };
  const row = rows.find((r) => r.path === wtPath);
  const same = owner && row && row.owner_pid === owner.pid && row.owner_start === owner.start;
  if (row && row.owner_pid !== null && !same && !isOrphan(row)) return { error: `worktree add refused: ${label(row)} held by pid ${row.owner_pid}` };
  if (!row || !fs.existsSync(wtPath)) {
    if (row) git(['worktree', 'prune'], cwd);
    const made = branchExists(ctx, branch) ? git(['worktree', 'add', wtPath, branch], cwd) : git(['worktree', 'add', '-b', branch, wtPath, 'HEAD'], cwd);
    if (made.status !== 0) return { error: `worktree add failed: ${firstLine(made)}` };
  }
  const own = [owner ? owner.pid : null, owner ? owner.start : null, lease || null];
  if (row) db.prepare('UPDATE worktrees SET owner_pid = ?, owner_start = ?, lease_id = ? WHERE path = ?').run(...own, wtPath);
  else {
    const head = git(['rev-parse', '--abbrev-ref', 'HEAD'], cwd).stdout.trim();
    const base = head && head !== 'HEAD' ? head : git(['rev-parse', 'HEAD'], cwd).stdout.trim();
    db.prepare('INSERT INTO worktrees (path, branch, base, phase_id, plan_id, owner_pid, owner_start, lease_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(wtPath, branch, base, phase, plan || null, ...own);
  }
  const out = { path: wtPath, branch, created: !row, reused: Boolean(row) };
  return { out, events: [{ type: 'worktree_add', branch, phase, plan: plan || null }] };
}

function remove(ctx, { phase, plan, force }) {
  const { db } = ctx;
  const key = plan ? `${phase}-${plan}` : phase;
  if (!NAME_RE.test(phase || '')) return { error: 'worktree remove: --phase required' };
  const row = db.prepare('SELECT * FROM worktrees WHERE branch = ?').get(`wt/${key}`);
  if (!row) return { out: { removed: false } };
  const why = force ? null : unsafeReason(ctx, row);
  if (why) return { error: `worktree remove refused: ${label(row)} is ${why}; merge it, or pass --force` };
  const d = drop(ctx, row);
  if (d.error) return d;
  return { out: { removed: true, path: row.path, branch: row.branch }, events: [eventOf('worktree_remove', info(row))] };
}

function reap(ctx) {
  const removed = [];
  const kept = [];
  let live = 0;
  for (const row of rowsOf(ctx.db)) {
    const keep = (reason) => kept.push({ ...info(row), reason });
    if (row.owner_pid === null) keep('owner_unknown');
    else if (!isOrphan(row)) live += 1;
    else {
      const why = unsafeReason(ctx, row);
      if (why) keep(why);
      else if (drop(ctx, row).error) keep('remove_failed');
      else removed.push(info(row));
    }
  }
  return { out: { removed, kept, live }, events: removed.map((e) => eventOf('worktree_reaped', e)) };
}

module.exports = { add, remove, reap };
