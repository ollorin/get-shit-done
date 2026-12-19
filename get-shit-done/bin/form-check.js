'use strict';
// Deterministic form checks: plan caps at plan time, planning-record cites after execution. Contract: references/rigour.md.
// Summary form (Self-Check section) stays in gsd-tools collectPhaseEvidenceErrors.
const fs = require('fs');
const path = require('path');
const matter = require('gray-matter');
const { planNumOf } = require('./plan-overlap.js');

// Standard rigour has the line cap only (a task that does not fit one executor dispatch is the planner's and checker's split rule); the plan and task counts cap spikes.
const CAPS = { spike: { lines: 150, tasks: 4, plans: 2 }, standard: { lines: 250 } };
const CITE = /\b(?:DECISIONS|ROADMAP)\.md:\d+/;
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const lineCount = (text) => text.replace(/\n$/, '').split('\n').length;
const taskCount = (text) => (text.match(/<task(?=[\s>])/g) || []).length;
const TIERS = ['haiku', 'sonnet'];
// Each <task>'s tier: the <model> element, else the tier="" attribute of the <task> tag (case-insensitive); null when absent or not a tier.
function planTasks(text) {
  return (text.match(/<task(?=[\s>])[\s\S]*?(?:<\/task>|$)/g) || []).map((t, i) => {
    const raw = (t.match(/<model>\s*([^<\s]*)\s*<\/model>/i) || t.match(/^<task\b[^>]*\btier\s*=\s*["']([^"']*)["']/i) || [])[1];
    const tier = raw && TIERS.includes(raw.toLowerCase()) ? raw.toLowerCase() : null;
    const name = (t.match(/<name>\s*([\s\S]*?)\s*<\/name>/i) || [])[1];
    return { name: name || `task ${i + 1}`, tier };
  });
}
// An untagged task (a plan written before the tag rule) runs on sonnet.
const DEFAULT_TIER = 'sonnet';
const routedTier = (t) => t.tier || DEFAULT_TIER;
const highestTier = (tasks) => tasks.reduce((hi, t) => (TIERS.indexOf(routedTier(t)) > TIERS.indexOf(hi) ? routedTier(t) : hi), 'haiku');
// D-c9573e (project.mode mvp): a risk plan carries a threat model; a plan that builds password hashing or card data needs a scope exit.
const THREAT_MODEL_HEADING = /^#{2,3}\s*threat model\b/im;
const CARRYOVER_HEADING = /^#{2,3}\s*Carried-over MVP coverage\b/im;
const SCOPE_EXIT_TERM = /\b(bcrypt|argon2|scrypt|pbkdf2|cvv|cvc|card[ _-]?number)\b/i;
const taskActions = (text) => (text.match(/<action>[\s\S]*?<\/action>/g) || []).join('\n');
const mvpPlanErrors = (file, text, fm, opts) => {
  const out = [];
  if (opts.risk && !THREAT_MODEL_HEADING.test(text)) out.push({ file, check: 'threat_model_section_missing', message: 'MVP risk phase: the plan needs a "## Threat model" section, abuse case and control per risk flow (D-c9573e)' });
  if (SCOPE_EXIT_TERM.test(taskActions(text)) && fm.scope_exit !== true) out.push({ file, check: 'scope_exit_unflagged', message: 'names custom password hashing or card data: set scope_exit: true (the phase then runs standard) or drop the term if the plan does not build it' });
  return out;
};
const outsidePlanning = (f) => typeof f === 'string' && !/^(\.\/)?\.planning(\/|$)/.test(f.trim());

// Plan-time checks (blocking, planner fixes before plan-check). Executed plans (a SUMMARY exists) are never reported:
// an executor cannot shrink a plan that already ran.
function checkPlans(phaseDir, dirFiles, level, opts = {}) {
  const caps = CAPS[level] || CAPS.standard;
  const errors = [];
  const plans = dirFiles.filter((f) => planNumOf(f) !== null && !dirFiles.includes(f.replace(/-PLAN\.md$/i, '-SUMMARY.md'))).sort();
  if (caps.plans !== undefined && plans.length > caps.plans) errors.push({ file: path.basename(phaseDir), check: 'plan_count', message: `${plans.length} plans exceed the ${level} cap of ${caps.plans}: the phase is too big` });
  for (const f of plans) {
    const text = read(path.join(phaseDir, f));
    if (text === null) continue;
    const lines = lineCount(text);
    const tasks = taskCount(text);
    if (lines > caps.lines) errors.push({ file: f, check: 'plan_lines', message: `${lines} lines exceed the ${level} cap of ${caps.lines}` });
    if (caps.tasks !== undefined && tasks > caps.tasks) errors.push({ file: f, check: 'plan_tasks', message: `${tasks} tasks exceed the ${level} cap of ${caps.tasks}` });
    const untagged = planTasks(text).filter((t) => !t.tier).map((t) => t.name);
    if (untagged.length > 0) errors.push({ file: f, check: 'task_tier_missing', message: `no valid tier tag (<model>haiku|sonnet</model> or tier="..." on <task>; opus is not a task tier: a task needing the top model must be split by the planner) on: ${untagged.join('; ')}` });
    let fm = {};
    try { fm = matter(text).data || {}; } catch { /* malformed frontmatter is reported by plan-structure */ }
    const files = Array.isArray(fm.files_modified) ? fm.files_modified : [];
    if (level !== 'spike' && files.length > 0 && !files.some(outsidePlanning)) errors.push({ file: f, check: 'evidence_only_plan', message: 'no file outside .planning/ in files_modified: evidence belongs to the task that built the behaviour' });
    if (fm.plan_stamp === undefined || fm.plan_stamp === null || fm.plan_stamp === '') errors.push({ file: f, check: 'plan_stamp_missing', message: 'no plan_stamp in frontmatter (copy plan_stamp from the init plan-phase output)' });
    if (opts.mvp) errors.push(...mvpPlanErrors(f, text, fm, opts));
  }
  if (opts.carryover && plans.length > 0 && !dirFiles.filter((f) => planNumOf(f) !== null).some((f) => CARRYOVER_HEADING.test(read(path.join(phaseDir, f)) || ''))) {
    errors.push({ file: path.basename(phaseDir), check: 'carryover_section_missing', message: 'first standard phase after MVP: one plan of the phase (executed ones count) needs a "## Carried-over MVP coverage" section listing the critical flows with only MVP-level tests' });
  }
  return errors;
}

// DECISIONS.md:<line> / ROADMAP.md:<line> in the phase's own PLAN and SUMMARY files. Not VERIFICATION/REVIEW files
// (they quote findings) and not ledger rows (append-only records the phase cannot rewrite).
function checkLineCites(cwd, phaseDir, dirFiles) {
  const errors = [];
  for (const f of dirFiles.filter((x) => /-(?:PLAN|SUMMARY)\.md$/i.test(x)).sort()) {
    const text = read(path.join(phaseDir, f));
    const m = text && text.match(CITE);
    if (m) errors.push({ file: path.relative(cwd, path.join(phaseDir, f)), check: 'line_cite', message: `planning-record line cite "${m[0]}": cite the record id instead` });
  }
  return errors;
}

module.exports = { CAPS, TIERS, DEFAULT_TIER, routedTier, planTasks, highestTier, checkPlans, checkLineCites };
