'use strict';
// Dispatch leases: `dispatch begin|end` (references/rigour.md rule 7). One lease per spawned agent, kept in
// the store row `leases` (shared by worktrees). A phase that never calls `dispatch` has no leases: its spend is unknown.
// Owner (executor leases): `begin` records { pid, start } of the process that owns the session. The tool's own pid is useless (it exits at once)
// and so is its parent (the per-command shell), so the owner is `--owner-pid`, else the nearest ancestor whose command is not a shell
// (normally the agent runtime), found with `ps`; `start` (ps lstart) guards against pid reuse. LIMITS: it proves the SESSION is gone, never that one
// executor inside a live session died; no `ps` or no non-shell ancestor = no owner = `unknown`, nothing reaped. `reapDead` closes a lease
// as stale only when the owner is gone AND no phase commit is newer than the lease's last heartbeat (events are folded into the heartbeat).
// Executor leases never expire by TTL (only `end`, `end --stale`, or the phase window closing); other roles close after the TTL.
// Wall time of a leased phase = the sum of lease spans. An open lease counts to the phase's LAST LOGGED EVENT, never the clock,
// and a lease closed as stale (`end --stale`, TTL, or the phase window closing) ends at that same event, so a dead session
// or a rate-limit pause adds nothing.
const path = require('path');
const { spawnSync } = require('child_process');
const { evPhase, phaseKey } = require('./roadmap-dispatch.js');
const planOverlap = require('./plan-overlap.js');

// EXCLUSIVE_ROLES: leases that never expire by TTL and carry an owner. `window` is exclusive per phase; `executor` is exclusive
// unless both leases carry --plan and the plans are file-disjoint (D-279; at most MAX_EXECUTORS).
const EXCLUSIVE_ROLES = new Set(['executor', 'window']);
const DEFAULT_TTL_MIN = 120;
const WINDOW_CLOSE = new Set(['phase_complete', 'phase_parked', 'phase_incomplete', 'phase_retry', 'phase_failed', 'phase_coordinator_death']);
const ROLE_RE = /^[a-z][a-z0-9-]*$/;

const ms = (iso) => Date.parse(iso);

// Leases are one kv row `leases` (a JSON array) in the store, shared by worktrees. begin, end and reapDead run inside the
// caller's store transaction; a read-only user calls load(cwd).
const readLeases = (db) => JSON.parse(db.prepare(`SELECT value FROM kv WHERE key = 'leases'`).get()?.value ?? '[]');
const writeLeases = (db, leases) => db.prepare(`INSERT INTO kv (key, value) VALUES ('leases', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(JSON.stringify(leases));
function load(cwd) {
  const db = require('./state-store.js').openStore(cwd);
  try { return readLeases(db); } finally { db.close(); }
}

// Heartbeats are real activity of the phase; the tool's own automatic closes are not.
const isHeartbeat = (e) => !(e.type === 'dispatch_end' && (e.stale === true || e.auto === true));

function lastEventMs(events, phase, beginMs) {
  const k = phaseKey(phase);
  let last = beginMs;
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || evPhase(e) !== k || !isHeartbeat(e)) continue;
    const t = ms(e.timestamp);
    if (!Number.isNaN(t) && t > last) last = t;
  }
  return last;
}

// Last activity of a lease: the later of what any worktree recorded on the lease and this worktree's own events.
const leaseLast = (l, events) => Math.max(lastEventMs(events, l.phase, ms(l.begin)), ms(l.last_event) || 0);
// Records the phase's latest local activity on its open leases, so another worktree (with its own log) can read it.
const touch = (leases, events, k) => leases.map((l) => (l.end || l.phase !== k ? l : { ...l, last_event: new Date(leaseLast(l, events)).toISOString() }));

// Closes open leases of the phase whose window ended (a close-type event after their begin) or that had no event for the TTL.
function reconcile(leases, events, phase, now, ttlMin) {
  const k = phaseKey(phase);
  const closed = [];
  const out = leases.map((l) => {
    if (l.end || l.phase !== k) return l;
    const b = ms(l.begin);
    const win = (Array.isArray(events) ? events : []).find((e) => e && evPhase(e) === k && WINDOW_CLOSE.has(e.type) && ms(e.timestamp) >= b);
    const last = leaseLast(l, events);
    if (win) { const c = { ...l, end: win.timestamp, closed: 'window', reason: `phase window closed by ${win.type}` }; closed.push(c); return c; }
    // An executor lease is closed only by `dispatch end` / `end --stale --reason`: a quiet long executor is not a dead one.
    if (!EXCLUSIVE_ROLES.has(l.role) && now - last > ttlMin * 60000) {
      const c = { ...l, end: new Date(last).toISOString(), closed: 'ttl', reason: `no event for ${Math.round((now - last) / 60000)} min (ttl ${ttlMin})` };
      closed.push(c);
      return c;
    }
    return l;
  });
  return { leases: out, closed };
}

const closeEvent = (l) => ({ type: 'dispatch_end', phase: l.phase, role: l.role, id: l.id, stale: l.closed !== 'end', auto: l.closed !== 'end' && l.closed !== 'stale', reason: l.reason || null, at: l.end });

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh', 'tcsh', 'csh']);
const ps = (pid, field) => { const r = spawnSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : ''; };
function ownerOf(pid) {
  const start = ps(pid, 'lstart');
  return Number.isInteger(pid) && pid > 1 && start ? { pid, start } : null;
}
function detectOwner() {
  let pid = process.ppid;
  for (let i = 0; i < 12 && pid > 1; i += 1) {
    const comm = path.basename(ps(pid, 'comm')).replace(/^-/, '');
    if (comm && !SHELLS.has(comm)) return ownerOf(pid);
    pid = Number(ps(pid, 'ppid')) || 0;
  }
  return null;
}
const ownerGone = (o) => { try { process.kill(o.pid, 0); } catch (e) { return e.code === 'ESRCH'; } const s = ps(o.pid, 'lstart'); return s !== '' && s !== o.start; };

const MAX_EXECUTORS = 2;
const endHint = (l) => `end it, or close it with \`dispatch end --stale ${l.id} --reason "<text>"\` when that agent is dead`;

// A second executor in one phase needs `--plan` on both leases, file-disjoint plans (plan-overlap.js), and at most MAX_EXECUTORS open.
// Open executor leases of other phases (cross-phase lanes) are checked for file overlap too.
function executorRefusal(cwd, k, open, plan, others) {
  const mine = open.filter((l) => l.role === 'executor');
  if (mine.length === 0) return plan && others.length > 0 ? overlapRefusal(cwd, plan, others) : null;
  const first = mine[0];
  if (!plan || mine.some((l) => !l.plan)) return `phase ${k} already has an open executor lease (${first.id}): a second executor needs --plan on both leases; ${endHint(first)}`;
  if (mine.length >= MAX_EXECUTORS) return `phase ${k} already has ${MAX_EXECUTORS} open executor leases (${mine.map((l) => l.id).join(', ')}): ${endHint(first)}`;
  return overlapRefusal(cwd, plan, [...mine, ...others]);
}
const overlapRefusal = (cwd, plan, mine) => { const c = planOverlap.leaseConflict(cwd, plan, mine.map((l) => l.plan)); return c ? `${c}; ${endHint(mine[0])}` : null; };

function begin({ db, cwd, phase, role, id, events, now = Date.now(), ttlMin = DEFAULT_TTL_MIN, ownerPid, reason, plan: planArg }) {
  const k = phaseKey(phase);
  // A bare plan number (`14`, `06b`) names a plan of this phase.
  const plan = k && /^\d+[a-z]?$/i.test(String(planArg || '')) ? `${k}-${planArg}` : planArg;
  if (!k) return { error: 'dispatch begin: --phase required' };
  if (!ROLE_RE.test(role || '')) return { error: 'dispatch begin: --role required (lowercase word, e.g. executor, reviewer)' };
  if (!id) return { error: 'dispatch begin: --id required' };
  const r = reconcile(touch(readLeases(db), events, k), events, k, now, ttlMin);
  const open = r.leases.filter((l) => !l.end && l.phase === k);
  const execRefusal = role === 'executor' ? executorRefusal(cwd, k, open, plan, r.leases.filter((l) => !l.end && l.phase !== k && l.role === 'executor' && l.plan)) : null;
  const refuse = open.find((l) => l.id === id) ? `lease ${id} is already open in phase ${k}`
    : execRefusal ? execRefusal
      : role === 'window' && open.find((l) => l.role === role) ? `phase ${k} already has an open ${role} lease (${open.find((l) => l.role === role).id}): ${endHint(open.find((l) => l.role === role))}`
      : role === 'window' && !reason && r.leases.find((l) => l.role === 'window' && l.phase === k) ? `phase ${k} already had a window (${r.leases.find((l) => l.role === 'window' && l.phase === k).id}); a second window needs --reason "<why the first could not cover it>"`
        : null;
  if (r.closed.length > 0 || refuse) writeLeases(db, r.leases);
  if (refuse) return { error: `dispatch begin refused: ${refuse}`, auto_closed: r.closed.map(closeEvent) };
  const owner = EXCLUSIVE_ROLES.has(role) ? (ownerPid ? ownerOf(ownerPid) : detectOwner()) : null;
  const lease = { id, role, phase: k, begin: new Date(now).toISOString(), end: null, ...(owner ? { owner } : {}), ...(role === 'window' && reason ? { begin_reason: reason } : {}), ...(role === 'executor' && plan ? { plan: planOverlap.repoRelative(cwd, plan) } : {}) };
  writeLeases(db, [...r.leases, lease]);
  return { lease, auto_closed: r.closed.map(closeEvent) };
}

// Closes every open lease: a lease restored from a dump has no live owner and must not block `begin`.
function closeOpen(db, reason, now) {
  writeLeases(db, readLeases(db).map((l) => (l.end ? l : { ...l, end: new Date(now).toISOString(), closed: 'stale', reason })));
}

function end({ db, id, stale, reason, events, now = Date.now() }) {
  if (!id) return { error: 'dispatch end: --id <agent> (or --stale <agent>) required' };
  if (stale && !reason) return { error: 'dispatch end --stale: --reason "<text>" required' };
  const leases = readLeases(db);
  const l = leases.find((x) => !x.end && x.id === id);
  if (!l) return { error: `dispatch end: no open lease with id ${id}` };
  const at = stale ? leaseLast(l, events) : now;
  const done = { ...l, end: new Date(at).toISOString(), closed: stale ? 'stale' : 'end', ...(stale ? { reason } : {}) };
  writeLeases(db, touch(leases.map((x) => (x === l ? done : x)), events, l.phase));
  return { lease: done };
}

// lastCommitMs: newest commit time (ms) of the phase, or 0. Returns one { id, status } per open executor lease of the phase:
// reaped | alive | unknown (no owner recorded) | recent_activity (owner gone but a phase commit is newer than the heartbeat).
function reapDead({ db, phase, events, lastCommitMs = 0 }) {
  const k = phaseKey(phase);
  if (!k) return { error: 'dispatch reap-dead: --phase required' };
  const leases = readLeases(db);
  const out = [];
  const closed = [];
  const next = leases.map((l) => {
    if (l.end || l.phase !== k || !EXCLUSIVE_ROLES.has(l.role)) return l;
    if (!l.owner) { out.push({ id: l.id, status: 'unknown' }); return l; }
    if (!ownerGone(l.owner)) { out.push({ id: l.id, status: 'alive' }); return l; }
    const beat = leaseLast(l, events);
    if (lastCommitMs > beat) { out.push({ id: l.id, status: 'recent_activity' }); return l; }
    const c = { ...l, end: new Date(beat).toISOString(), closed: 'stale', reason: `owner pid ${l.owner.pid} is gone` };
    closed.push(c);
    out.push({ id: l.id, status: 'reaped' });
    return c;
  });
  if (closed.length > 0) writeLeases(db, touch(next, events, k));
  return { leases: out, closed };
}

// Lease-based spend for a phase, or null when the phase never used `dispatch` (spend unknown).
function spend(cwd, events, phase) {
  const k = phaseKey(phase);
  const mine = load(cwd).filter((l) => l.phase === k);
  if (mine.length === 0) return null;
  let reset = -Infinity;
  for (const e of Array.isArray(events) ? events : []) {
    if (e && evPhase(e) === k && (e.type === 'phase_complete' || (e.type === 'phase_parked' && e.reason === 'budget_exceeded'))) reset = Math.max(reset, ms(e.timestamp) || -Infinity);
  }
  const span = (l) => { const b = ms(l.begin); return Math.max(0, (l.end ? ms(l.end) : leaseLast(l, events)) - b); };
  const cur = mine.filter((l) => ms(l.begin) > reset);
  const min = (x) => Math.round((x / 60000) * 10) / 10;
  return { wall_minutes_spent: min(cur.reduce((a, l) => a + span(l), 0)), dispatches_spent: cur.length, total_wall_minutes: min(mine.reduce((a, l) => a + span(l), 0)), total_dispatches: mine.length };
}

// Spawn events with no lease behind them: a phase with no lease counts every spawn event; otherwise only `model_selected` (one per spawn)
// beyond the lease count. `task_outcome`/`tier_escalation` are per task, not per agent, so they only count for a phase with no lease at all.
const SPAWN_EVENTS = new Set(['model_selected', 'task_outcome', 'tier_escalation']);
function unleasedSpawns(cwd, events, phase) {
  const k = phaseKey(phase);
  const mine = (Array.isArray(events) ? events : []).filter((e) => e && evPhase(e) === k);
  const leaseCount = load(cwd).filter((l) => l.phase === k).length;
  const spawns = mine.filter((e) => SPAWN_EVENTS.has(e.type)).length;
  const per = mine.filter((e) => e.type === 'model_selected').length;
  const unleased = leaseCount === 0 ? spawns : Math.max(0, per - leaseCount);
  return unleased > 0 ? [{ type: 'spawns_without_lease', phase: k, spawn_events: leaseCount === 0 ? spawns : per, leases: leaseCount, message: `phase ${k}: ${unleased} spawn event(s) with no \`dispatch begin\` lease; its time is not measured (rigour.md rule 7)` }] : [];
}

// Live windows of a phase: count, minutes (lease spans) and the reasons recorded on second-or-later windows.
function windows(cwd, events, phase) {
  const mine = load(cwd).filter((l) => l.phase === phaseKey(phase) && l.role === 'window');
  const span = mine.reduce((a, l) => a + Math.max(0, (l.end ? ms(l.end) : leaseLast(l, events)) - ms(l.begin)), 0);
  return { count: mine.length, minutes: Math.round((span / 60000) * 10) / 10, reasons: mine.map((l) => l.begin_reason).filter(Boolean) };
}

// Earliest lease begin (ms) of the phase, or null.
const firstBegin = (cwd, phase) => { const b = load(cwd).filter((l) => l.phase === phaseKey(phase)).map((l) => ms(l.begin)).filter((t) => !Number.isNaN(t)); return b.length ? Math.min(...b) : null; };

module.exports = { closeOpen, windows, unleasedSpawns, firstBegin, begin, end, reapDead, spend, load, closeEvent, DEFAULT_TTL_MIN, WINDOW_CLOSE, ownerOf, detectOwner, ownerGone, MAX_EXECUTORS };
