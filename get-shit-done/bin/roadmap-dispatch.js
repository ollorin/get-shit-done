'use strict';

// Pure state machine behind `gsd-tools roadmap next|record`. No I/O: the caller
// supplies parsed phases, the execution-log events and a disk-truth function,
// and appends the events these functions return. Disk is truth, the log is the
// audit trail (a phase counts as complete only when `truth(phase)` says so).

const GAP_CYCLE_LIMIT = 1;
const WAITING = 'waiting_owner_approval';

const DEATH_RE = /(rate[- ]limit|session limit|usage limit|hit your limit|limit reached|resets? (at|in)\b|context (window|limit|overflow)|stalled|unresponsive|died)/i;

const phaseKey = (p) => (p == null ? null : String(p).trim().replace(/^0+(?=\d)/, ''));
const evPhase = (e) => phaseKey(e && (e.phase != null ? e.phase : e.data && e.data.phase));

// Numbers count only in a list led by "Phase(s)" or opening the line; parenthesised prose and
// version strings are ignored, and "53-65" / "18 to 24" expand to every integer phase between.
const NUM = '\\d+[a-z]?(?:\\.\\d+)?';
const SEP = '\\s*(?:,|&|\\band\\b|\\bto\\b|-|–)\\s*(?:Phases?\\s+)?';
const LIST_RE = new RegExp(`(?:^|\\bPhases?\\s+)(${NUM}(?:${SEP}${NUM})*)`, 'gi');
const ITEM_RE = new RegExp(`(${NUM})(?:\\s*(?:\\bto\\b|-|–)\\s*(?:Phases?\\s+)?(${NUM}))?`, 'gi');
const INT_RE = /^\d+$/;

const expandItem = ([, a, b]) => {
  if (!b) return [a];
  if (!INT_RE.test(a) || !INT_RE.test(b) || +b < +a) return [a, b];
  return Array.from({ length: +b - +a + 1 }, (_, i) => String(+a + i));
};

function parseDeps(depends) {
  const text = String(depends || '').replace(/\([^)]*\)/g, ' ').trim();
  if (/^(none|nothing|no\b)/i.test(text)) return [];
  const nums = [...text.matchAll(LIST_RE)].flatMap((m) => [...m[1].matchAll(ITEM_RE)].flatMap(expandItem));
  return [...new Set(nums.map(phaseKey))];
}

// Fold the event stream into one state per phase.
function foldEvents(events) {
  const by = new Map();
  const get = (k) => {
    if (!by.has(k)) by.set(k, { state: 'none', gap_cycles: 0, started: false, dep_parked: false });
    return by.get(k);
  };
  for (const e of Array.isArray(events) ? events : []) {
    const k = evPhase(e);
    if (k == null || !e.type) continue;
    switch (e.type) {
      case 'phase_start': { const s = get(k); if (s.state === 'parked') s.gap_cycles = 0; s.state = 'running'; s.started = true; s.dep_parked = false; break; }
      case 'gap_cycle': { const s = get(k); s.state = 'running'; s.gap_cycles += 1; s.started = true; break; }
      case 'phase_retry': get(k).state = 'running'; break;
      case 'phase_complete': { const s = get(k); s.state = 'complete'; s.dep_parked = false; break; }
      case 'phase_incomplete': get(k).state = e.action === 'gap_cycle' ? 'gap_pending' : 'parked'; break;
      // dependency_parked is derived from the dependency's current state, so it is an audit note, never a state.
      case 'phase_parked': { const s = get(k); if (e.reason === 'dependency_parked') s.dep_parked = true; else { s.state = 'parked'; } break; }
      case 'phase_failed': get(k).state = 'failed'; break;
      default: break;
    }
  }
  return by;
}

function hasEvent(events, type) {
  return (Array.isArray(events) ? events : []).some((e) => e && e.type === type);
}

// Phases the run touched (started or parked/failed) that are not proven complete.
function incompletePhases(events, truth) {
  const folded = foldEvents(events);
  const out = [];
  for (const [k, s] of folded) {
    const involved = s.started || s.dep_parked || s.state === 'parked' || s.state === 'failed' || s.state === 'gap_pending';
    if (!involved) continue;
    if (s.state === 'complete' && truth(k)) continue;
    out.push(k);
  }
  return out;
}

// blocked = phases parked/failed for their own reason (unless retrying parked) and every transitive
// dependent of one, recomputed from the current state on every call.
function blockedSet(phases, folded, done, retryParked) {
  const blocked = new Set();
  for (const p of phases) {
    const k = phaseKey(p.number);
    if (done.has(k)) continue;
    const st = (folded.get(k) || { state: 'none' }).state;
    if (st === 'failed' || (st === 'parked' && !retryParked)) blocked.add(k);
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of phases) {
      const k = phaseKey(p.number);
      if (done.has(k) || blocked.has(k)) continue;
      if (parseDeps(p.depends_on).some((d) => blocked.has(d))) { blocked.add(k); grew = true; }
    }
  }
  return blocked;
}

function resumeState(events, phases, truth) {
  const folded = foldEvents(events);
  const completed = [];
  const isDone = (k) => truth(k);
  const doneAll = new Set(phases.map((p) => phaseKey(p.number)).filter((k) => isDone(k)));
  const blockedNow = blockedSet(phases, folded, doneAll, false);
  const parked = [];
  const startedIncomplete = [];
  for (const p of phases) {
    const k = phaseKey(p.number);
    if (isDone(k)) { completed.push(k); continue; }
    const s = folded.get(k);
    if (blockedNow.has(k)) { parked.push(k); continue; }
    if (!s) continue;
    if (s.state === 'parked' || s.state === 'failed') parked.push(k);
    else if (s.started) startedIncomplete.push(k);
  }
  return { completed_phases: completed, started_incomplete: startedIncomplete, parked };
}

function next(input) {
  const { phases, events, truth } = input;
  const cfg = input.config || {};
  const folded = foldEvents(events);
  const log = [];
  const stateOf = (k) => (folded.get(k) || { state: 'none', gap_cycles: 0 });
  const done = new Set(phases.map((p) => phaseKey(p.number)).filter((k) => truth(k)));

  const blocked = blockedSet(phases, folded, done, input.retryParked);
  const exclude = new Set(input.exclude || []);

  const claims = input.claimed instanceof Map ? input.claimed : new Map();
  const claimedList = phases.map((p) => phaseKey(p.number)).filter((k) => !done.has(k) && claims.has(k)).map((k) => ({ phase: k, owner: claims.get(k) }));
  const claimedKeys = new Set(claimedList.map((c) => c.phase));
  const base = { models: { coordinator: cfg.coordinator_model || 'sonnet' }, ...(claimedList.length > 0 ? { claimed: claimedList } : {}) };
  const og = input.ownerGate || {};
  const waiting = (kind, status) => ({ ...base, action: WAITING, status: WAITING, blocked_by_owner_gate: kind, gate_status: status || 'pending', log: [] });
  if (og.blocked_by && og.blocked_by !== 'pr') return waiting(og.blocked_by, og.status);
  const free = Math.max(0, cfg.max_phases - exclude.size);
  const item = (p) => {
    const k = phaseKey(p.number);
    const s = stateOf(k);
    const common = { ...base, phase: k, name: p.name, model: base.models.coordinator, phase_risk_domains: input.riskDomains ? input.riskDomains(k) : [] };
    if (s.state === 'gap_pending') {
      return { started: true, ...common, action: 'gap_cycle', args: `${k} --gaps --auto`, log: [{ type: 'gap_cycle', phase: k }] };
    }
    const resumed = s.state === 'running' || (s.state === 'parked' && input.retryParked === true && !!input.hasCheckpoint && input.hasCheckpoint(k));
    return { started: resumed, ...common, action: 'spawn_coordinator', args: `${k} --auto${cfg.legacy ? ' --legacy' : ''}`, resumed, log: [{ type: 'phase_start', phase: k, name: p.name, resumed }] };
  };
  const ready = phases.filter((p) => {
    const k = phaseKey(p.number);
    return !done.has(k) && !blocked.has(k) && !exclude.has(k) && !claimedKeys.has(k) && parseDeps(p.depends_on).every((d) => done.has(d));
  }).map(item);
  const items = [...ready.filter((i) => i.started), ...ready.filter((i) => !i.started)].slice(0, free)
    .map(({ started, ...rest }) => rest);
  if (items.length > 0) {
    const { log: _first, ...head } = items[0];
    return { ...head, phases: items.map(({ log: _l, ...rest }) => rest), free_slots: free - items.length, log: items.flatMap((i) => i.log) };
  }

  for (const p of phases) {
    const k = phaseKey(p.number);
    if (blocked.has(k) && stateOf(k).state !== 'parked' && stateOf(k).state !== 'failed' && !stateOf(k).dep_parked) {
      log.push({ type: 'phase_parked', phase: k, reason: 'dependency_parked' });
    }
  }
  if (exclude.size > 0 || ready.length > 0 || claimedList.some((c) => !blocked.has(c.phase))) return { ...base, action: 'nothing_ready', excluded: [...exclude], free_slots: free, log };
  const remaining = phases.map((p) => phaseKey(p.number)).filter((k) => !done.has(k));
  if (blocked.size > 0) {
    return { ...base, action: 'done', complete: false, parked: [...blocked], completed_phases: [...done], log };
  }
  if (remaining.length > 0) {
    return { ...base, action: 'done', complete: false, error: 'deadlock', parked: remaining, completed_phases: [...done], log };
  }
  if (!input.gateMarked) return { ...base, action: 'integration_gate', log };
  if (og.pr_waiting) return waiting('pr', og.status);
  if (!input.prRecorded) {
    return { ...base, action: 'pr', base_branch: cfg.base_branch || null, has_remote: input.hasRemote === true, log };
  }
  return { ...base, action: 'done', complete: true, completed_phases: [...done], log };
}

function incompleteEvent(k, truth, folded, reason, gapCycleDone) {
  const gaps = (folded.get(k) || { gap_cycles: 0 }).gap_cycles;
  const action = gaps < GAP_CYCLE_LIMIT && !gapCycleDone ? 'gap_cycle' : 'park';
  const events = [{ type: 'phase_incomplete', phase: k, action, reason, errors: truth.errors || [] }];
  if (action === 'park') events.push({ type: 'phase_parked', phase: k, reason: 'gaps_after_closure_cycle' });
  return { action, events, errors: truth.errors || [] };
}

// A spike phase whose VERIFICATION still has an open CRITICAL/HIGH is parked only after the one ruling dispatch was
// logged (`spike_ruling` event): before that, `record` says `ruling` and parks nothing.
// The phase's events since its latest window opened: a `phase_start` that follows a park (a retry of a parked phase). A resumed
// `phase_start` (a re-spawned dead coordinator) continues the window, so one ruling stays ONE ruling.
const windowEvents = (input, k) => {
  const mine = (input.events || []).filter((e) => e && evPhase(e) === k);
  let start = -1;
  let parked = false;
  mine.forEach((e, i) => {
    if (e.type === 'phase_parked' && e.reason !== 'dependency_parked') parked = true;
    else if (e.type === 'phase_start' && parked) { start = i; parked = false; }
  });
  return mine.slice(start + 1);
};
const OPEN_CH_RE = /open_critical_high \d+ and no ruling id/;
const needsSpikeRuling = (input, k, truth) => {
  if (input.spike !== true || !(truth.work_errors || truth.errors || []).some((m) => OPEN_CH_RE.test(m))) return false;
  return !windowEvents(input, k).some((e) => e.type === 'spike_ruling');
};

// Verifier-owned frontmatter omissions at spike (criteria_decided, headline): a gap cycle cannot write them, so the phase goes back to
// the verifier step once per window (action `retry`, reason `verifier_omission`); a second omission falls through to the gap path.
const OMISSION_RE = /frontmatter must carry criteria_decided|frontmatter must carry headline/;
const verifierOmission = (input, k, truth) => {
  if (input.spike !== true || !(truth.work_errors || truth.errors || []).some((m) => OMISSION_RE.test(m))) return null;
  if (windowEvents(input, k).some((e) => e.type === 'phase_retry' && e.reason === 'verifier_omission')) return null;
  return { phase: k, action: 'retry', reason: 'verifier_omission', resume_step: 'verify', events: [{ type: 'phase_retry', phase: k, ladder: 'retry', reason: 'verifier_omission', error: (truth.errors || []).join('; ').slice(0, 300) }], errors: truth.errors || [] };
};

function record(input) {
  const k = phaseKey(input.phase);
  const truth = input.truth || { complete: false, errors: [] };
  const folded = foldEvents(input.events);
  let result = input.result;
  if (typeof result === 'string') {
    try { result = JSON.parse(result); } catch { /* keep text */ }
  }
  if (typeof result === 'string' && STATUS_WORDS.has(result.trim())) result = { status: result.trim() };
  if (typeof result === 'string' && /^[a-z_]+$/i.test(result.trim())) return unknownStatus(k, result.trim());
  if (typeof result === 'string' || result == null) {
    const text = String(result == null ? '' : result);
    if (DEATH_RE.test(text)) {
      return { phase: k, action: 'respawn_death', events: [{ type: 'phase_coordinator_death', phase: k, reason: text.slice(0, 200) }] };
    }
    return failure(input, k, text || 'unparseable coordinator result');
  }
  switch (result.status) {
    case 'completed':
      if (truth.complete) return completeAction(k, truth, true);
      if (formOnly(truth)) return formDebtAction(k, truth);
      if (needsSpikeRuling(input, k, truth)) return { phase: k, action: 'ruling', events: [], errors: truth.errors || [] };
      if (verifierOmission(input, k, truth)) return verifierOmission(input, k, truth);
      return { phase: k, ...incompleteEvent(k, truth, folded, 'completed_without_disk_truth') };
    case 'gaps_found': {
      // Disk is truth: a gaps claim over a phase that is already complete on disk is not a gap.
      if (truth.complete) return completeAction(k, truth);
      if (formOnly(truth)) return formDebtAction(k, truth);
      if (needsSpikeRuling(input, k, truth)) return { phase: k, action: 'ruling', events: [], errors: truth.errors || [] };
      if (verifierOmission(input, k, truth)) return verifierOmission(input, k, truth);
      return { phase: k, ...incompleteEvent(k, truth, folded, 'gaps_found', result.gap_cycle_done === true) };
    }
    case 'completed_with_deferrals':
      return { phase: k, action: 'spawn_deferred', deferred: result.deferred || [], events: [] };
    case 'blocked':
    case 'human_needed':
      return { phase: k, action: 'park', events: [{ type: 'phase_parked', phase: k, reason: result.reason || result.status }] };
    case 'failed':
      return failure(input, k, result.error || 'phase failed', result.step, false);
    default:
      return unknownStatus(k, String(result.status));
  }
}

// Form debt has one mechanism: `phase complete N --form-debt` writes it into VERIFICATION frontmatter. Disk truth with
// zero missing work and at least one form error is never a gap: the orchestrator runs that command, then records again.
const formOnly = (truth) => Array.isArray(truth.work_errors) && truth.work_errors.length === 0 && Array.isArray(truth.form_errors) && truth.form_errors.length > 0;
// `gates_pending`: the completion was recorded off disk truth although the coordinator did not report `completed`, so the orchestrator
// never ran gates 5a/5b for it; the workflow runs them when this field is set.
const completeAction = (k, truth, reportedCompleted = false) => ({ phase: k, action: 'complete', ...(reportedCompleted ? {} : { gates_pending: ['5a', '5b'] }), ...(Array.isArray(truth.form_debt) && truth.form_debt.length > 0 ? { form_debt: truth.form_debt } : {}), events: [{ type: 'phase_complete', phase: k }] });
const formDebtAction = (k, truth) => ({ phase: k, action: 'complete_form_debt', command: `phase complete ${k} --form-debt`, form_errors: truth.form_errors, events: [] });

const STATUS_WORDS = new Set(['completed', 'gaps_found', 'completed_with_deferrals', 'blocked', 'human_needed', 'failed']);
const unknownStatus = (k, word) => ({ phase: k, events: [], usage_error: `roadmap record: unknown status "${word}"; allowed: ${[...STATUS_WORDS].join('|')}` });

// Disk is truth: a failure report over a phase that is already complete on disk is no failure and never walks the ladder,
// except a red gate (5a/5b): the gates run after completion, so a red one parks the phase instead of re-requesting itself.
const GATE_FAILURE = /^(integration_test_failure|ui_qa)/i;
function failure(input, k, error, step, unreported = true) {
  if (input.truth && input.truth.complete) {
    if (/^(integration|ui_qa)$/i.test(String(step || '')) || GATE_FAILURE.test(String(error || ''))) {
      return { phase: k, action: 'park', events: [{ type: 'phase_parked', phase: k, reason: `gate_failed: ${String(error || step).slice(0, 200)}` }] };
    }
    return completeAction(k, input.truth, !unreported);
  }
  const ladder = typeof input.ladder === 'function' ? input.ladder(k, error, step) : { action: 'escalate' };
  if (ladder.action === 'retry' || ladder.action === 'debug') {
    return { phase: k, action: ladder.action, attempts: ladder.attempts, events: [{ type: 'phase_retry', phase: k, ladder: ladder.action, error }] };
  }
  return { phase: k, action: 'fail', attempts: ladder.attempts, events: [{ type: 'phase_failed', phase: k, error, ladder: ladder.action }] };
}

module.exports = { next, record, foldEvents, incompletePhases, resumeState, parseDeps, phaseKey, evPhase, hasEvent, GAP_CYCLE_LIMIT };
