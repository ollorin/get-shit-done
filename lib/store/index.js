const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const Database = require('better-sqlite3')

const SCHEMA_PATH = path.join(__dirname, 'schema.sql')
// Append-only: entry N upgrades user_version N-1 to N. Never edit an applied entry.
const MIGRATIONS = [
  () => fs.readFileSync(SCHEMA_PATH, 'utf-8'),
  () => `
    ALTER TABLE decisions ADD COLUMN data TEXT NOT NULL DEFAULT '{}';
    CREATE TABLE state_items (
      id INTEGER PRIMARY KEY,
      list TEXT NOT NULL CHECK (list IN ('decisions','blockers','metrics')),
      text TEXT NOT NULL
    );
  `
]

const STATUS = {
  phase: ['pending', 'in_progress', 'completed', 'blocked', 'failed', 'gaps_found', 'human_needed'],
  plan: ['pending', 'in_progress', 'completed', 'blocked', 'failed'],
  milestone: ['draft', 'active', 'completed', 'archived']
}

function fail(code, message) {
  return Object.assign(new Error(message), { code })
}

function resolveStorePath(cwd = process.cwd()) {
  let commonDir
  try {
    commonDir = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    throw fail('NOT_A_GIT_REPO', `GSD store needs a git repository: ${cwd}`)
  }
  return path.join(fs.realpathSync(path.resolve(cwd, commonDir)), 'gsd-state.db')
}

function migrate(db) {
  db.transaction(() => {
    const current = db.pragma('user_version', { simple: true })
    if (current > MIGRATIONS.length) {
      throw fail('STORE_TOO_NEW', `Store schema v${current} is newer than this GSD (v${MIGRATIONS.length})`)
    }
    MIGRATIONS.slice(current).forEach((sql, i) => {
      db.exec(sql())
      db.pragma(`user_version = ${current + i + 1}`)
    })
  }).immediate()
}

function openStore(cwd) {
  const db = new Database(resolveStorePath(cwd))
  try {
    db.pragma('busy_timeout = 5000')
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    migrate(db)
    return db
  } catch (e) {
    db.close()
    throw e
  }
}

function tx(db, fn) {
  return db.transaction(fn).immediate()
}

function assertStatus(kind, value) {
  const allowed = STATUS[kind]
  if (!allowed) throw fail('BAD_STATUS', `Unknown status kind: ${kind}`)
  if (!allowed.includes(value)) throw fail('BAD_STATUS', `Invalid ${kind} status: ${value}`)
}

function required(row, code, what, id) {
  if (!row) throw fail(code, `${what} not found: ${id}`)
  return row
}

// Phases
function createPhase(db, { id, milestoneId, name, goal, status = 'pending', riskDomains = '[]', rigour = 'standard' }) {
  assertStatus('phase', status)
  return db.prepare(
    `INSERT INTO phases (id, milestone_id, name, goal, status, risk_domains, rigour) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, milestoneId, name, goal, status, riskDomains, rigour)
}

function getPhase(db, id) {
  return db.prepare(`SELECT * FROM phases WHERE id = ?`).get(id)
}

function getPhaseByNumber(db, id) {
  return required(getPhase(db, id), 'PHASE_NOT_FOUND', 'Phase', id)
}

function listPhases(db, milestoneId) {
  return milestoneId === undefined
    ? db.prepare(`SELECT * FROM phases ORDER BY id`).all()
    : db.prepare(`SELECT * FROM phases WHERE milestone_id = ? ORDER BY id`).all(milestoneId)
}

function updatePhaseStatus(db, id, status) {
  assertStatus('phase', status)
  return db.prepare(`UPDATE phases SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, id)
}

function deletePhase(db, id) {
  return db.prepare(`DELETE FROM phases WHERE id = ?`).run(id)
}

function getPhaseDependencies(db, id) {
  const row = db.prepare(`SELECT depends_on FROM phases WHERE id = ?`).get(id)
  return row ? JSON.parse(row.depends_on) : []
}

function setPhaseDependencies(db, id, deps) {
  return db.prepare(`UPDATE phases SET depends_on = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(JSON.stringify(deps), id)
}

// Plans
function createPlan(db, { id, phaseId, name, objective, wave = 1, status = 'pending', dependsOn = '[]', filesModified = '[]' }) {
  assertStatus('plan', status)
  return db.prepare(
    `INSERT INTO plans (id, phase_id, name, objective, wave, status, depends_on, files_modified) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, phaseId, name, objective, wave, status, dependsOn, filesModified)
}

function getPlan(db, id) {
  return db.prepare(`SELECT * FROM plans WHERE id = ?`).get(id)
}

function listPlans(db, phaseId) {
  return phaseId === undefined
    ? db.prepare(`SELECT * FROM plans ORDER BY id`).all()
    : db.prepare(`SELECT * FROM plans WHERE phase_id = ? ORDER BY id`).all(phaseId)
}

function updatePlanStatus(db, id, status) {
  assertStatus('plan', status)
  return db.prepare(`UPDATE plans SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, id)
}

// Milestones
function createMilestone(db, { name, version, status = 'draft' }) {
  assertStatus('milestone', status)
  return db.prepare(`INSERT INTO milestones (name, version, status) VALUES (?, ?, ?)`).run(name, version, status)
}

function getMilestone(db, id) {
  return db.prepare(`SELECT * FROM milestones WHERE id = ?`).get(id)
}

function getActiveMilestone(db) {
  return required(db.prepare(`SELECT * FROM milestones WHERE status = 'active'`).get(), 'NO_ACTIVE_MILESTONE', 'Active milestone', '-')
}

function listMilestones(db) {
  return db.prepare(`SELECT * FROM milestones ORDER BY id`).all()
}

// Key-value state (free STATE.md fields, retry counters)
function kvSet(db, key, value) {
  return db.prepare(`INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value)
}

function kvGet(db, key) {
  return db.prepare(`SELECT value FROM kv WHERE key = ?`).get(key)?.value
}

function kvDelete(db, key) {
  return db.prepare(`DELETE FROM kv WHERE key = ?`).run(key)
}

function kvList(db) {
  return db.prepare(`SELECT key, value FROM kv ORDER BY key`).all()
}

// Run events
function appendRunEvent(db, { eventType, phaseId = null, planId = null, data = '{}' }) {
  return db.prepare(
    `INSERT INTO run_events (event_type, phase_id, plan_id, data) VALUES (?, ?, ?, ?)`
  ).run(eventType, phaseId, planId, data)
}

module.exports = {
  resolveStorePath, openStore, tx, STATUS, assertStatus,
  createPhase, getPhase, getPhaseByNumber, listPhases, listPhasesByMilestone: listPhases,
  updatePhaseStatus, deletePhase, getPhaseDependencies, setPhaseDependencies,
  createPlan, getPlan, listPlans, listPlansByPhase: listPlans, updatePlanStatus,
  createMilestone, getMilestone, getActiveMilestone, listMilestones,
  kvSet, kvGet, kvDelete, kvList,
  appendRunEvent
}
