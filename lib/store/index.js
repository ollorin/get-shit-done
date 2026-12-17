const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')
const Database = require('better-sqlite3')

const SCHEMA_PATH = path.join(__dirname, 'schema.sql')

const PHASE_STATUS = ['pending', 'in_progress', 'completed', 'blocked', 'failed', 'gaps_found', 'human_needed']
const PLAN_STATUS = ['pending', 'in_progress', 'completed', 'blocked', 'failed']
const MILESTONE_STATUS = ['draft', 'active', 'completed', 'archived']

function resolveStorePath(cwd = process.cwd()) {
  try {
    const commonDir = execSync('git rev-parse --git-common-dir', {
      cwd,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore']
    }).trim()
    const resolvedCommonDir = path.resolve(cwd, commonDir)
    const dbPath = path.join(resolvedCommonDir, 'gsd-state.db')
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    return dbPath
  } catch {
    const dbPath = path.join(cwd, '.planning', 'state.db')
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    return dbPath
  }
}

function openStore(cwd) {
  const dbPath = resolveStorePath(cwd)
  const db = new Database(dbPath)

  db.pragma('journal_mode = WAL')
  db.pragma('busy_timeout = 5000')
  db.pragma('foreign_keys = ON')

  const userVersion = db.pragma('user_version', { simple: true })
  if (userVersion === 0) {
    const schema = fs.readFileSync(SCHEMA_PATH, 'utf-8')
    db.exec(schema)
    db.pragma('user_version = 1')
  }

  return db
}

function tx(db, fn) {
  return db.transaction(fn).immediate()
}

function assertStatus(kind, value) {
  const allowed = kind === 'phase' ? PHASE_STATUS : kind === 'plan' ? PLAN_STATUS : MILESTONE_STATUS
  if (!allowed.includes(value)) {
    const err = new Error(`Invalid ${kind} status: ${value}`)
    err.code = 'BAD_STATUS'
    throw err
  }
}

// Phase CRUD - only create, get, updateStatus, update, delete, list (used by commands)
function createPhase(db, { id, milestoneId, name, goal, status = 'pending', riskDomains = '[]', rigour = 'standard' }) {
  assertStatus('phase', status)
  return db.prepare(
    `INSERT INTO phases (id, milestone_id, name, goal, status, risk_domains, rigour) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, milestoneId, name, goal, status, riskDomains, rigour)
}

function getPhase(db, id) {
  return db.prepare(`SELECT rowid, * FROM phases WHERE id = ?`).get(id)
}

function getPhaseByNumber(db, id) {
  const phase = db.prepare(`SELECT rowid, * FROM phases WHERE id = ?`).get(id)
  if (!phase) {
    const err = new Error(`Phase not found: ${id}`)
    err.code = 'PHASE_NOT_FOUND'
    throw err
  }
  return phase
}

function getPhaseRowId(db, id) {
  const phase = db.prepare(`SELECT rowid FROM phases WHERE id = ?`).get(id)
  if (!phase) {
    const err = new Error(`Phase not found: ${id}`)
    err.code = 'PHASE_NOT_FOUND'
    throw err
  }
  return phase.rowid
}

function listPhasesByMilestone(db, milestoneId) {
  return db.prepare(`SELECT * FROM phases WHERE milestone_id = ? ORDER BY id`).all(milestoneId)
}

function getPhaseDependencies(db, phaseId) {
  const key = `phase:${phaseId}:deps`
  const value = kvGet(db, key)
  if (!value) return []
  try {
    return JSON.parse(value)
  } catch {
    return []
  }
}

function setPhaseDependencies(db, phaseId, deps) {
  const key = `phase:${phaseId}:deps`
  return kvSet(db, key, JSON.stringify(deps))
}

function getActiveMilestone(db) {
  const milestone = db.prepare(`SELECT * FROM milestones WHERE status = 'active'`).get()
  if (!milestone) {
    const err = new Error('No active milestone found')
    err.code = 'NO_ACTIVE_MILESTONE'
    throw err
  }
  return milestone
}

function getMilestoneRowId(db, id) {
  const milestone = db.prepare(`SELECT id FROM milestones WHERE id = ?`).get(id)
  if (!milestone) {
    const err = new Error(`Milestone not found: ${id}`)
    err.code = 'MILESTONE_NOT_FOUND'
    throw err
  }
  return milestone.id
}

function getPlanById(db, id) {
  return db.prepare(`SELECT rowid, * FROM plans WHERE id = ?`).get(id)
}

function listPlansByPhase(db, phaseId) {
  return db.prepare(`SELECT * FROM plans WHERE phase_id = ? ORDER BY id`).all(phaseId)
}

function updatePhaseStatus(db, id, status) {
  assertStatus('phase', status)
  return db.prepare(`UPDATE phases SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, id)
}

function updatePhase(db, id, { name, goal, riskDomains, rigour, status }) {
  const updates = []
  const params = []
  if (name !== undefined) { updates.push('name = ?'); params.push(name) }
  if (goal !== undefined) { updates.push('goal = ?'); params.push(goal) }
  if (riskDomains !== undefined) { updates.push('risk_domains = ?'); params.push(riskDomains) }
  if (rigour !== undefined) { updates.push('rigour = ?'); params.push(rigour) }
  if (status !== undefined) {
    assertStatus('phase', status)
    updates.push('status = ?')
    params.push(status)
  }
  if (updates.length === 0) return { changes: 0 }
  updates.push('updated_at = datetime(\'now\')')
  params.push(id)
  return db.prepare(`UPDATE phases SET ${updates.join(', ')} WHERE id = ?`).run(...params)
}

function deletePhase(db, id) {
  return db.prepare(`DELETE FROM phases WHERE id = ?`).run(id)
}

function listPhases(db, milestoneId) {
  if (milestoneId) {
    return db.prepare(`SELECT * FROM phases WHERE milestone_id = ? ORDER BY id`).all(milestoneId)
  }
  return db.prepare(`SELECT * FROM phases ORDER BY id`).all()
}

// Plan CRUD - only create, get, updateStatus, update, delete, list (used by commands)
function createPlan(db, { id, phaseId, name, objective, wave = 1, status = 'pending', dependsOn = '[]', filesModified = '[]' }) {
  assertStatus('plan', status)
  return db.prepare(
    `INSERT INTO plans (id, phase_id, name, objective, wave, status, depends_on, files_modified) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, phaseId, name, objective, wave, status, dependsOn, filesModified)
}

function getPlan(db, id) {
  return db.prepare(`SELECT rowid, * FROM plans WHERE id = ?`).get(id)
}

function updatePlanStatus(db, id, status) {
  assertStatus('plan', status)
  return db.prepare(`UPDATE plans SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, id)
}

function updatePlan(db, id, { name, objective, wave, dependsOn, filesModified, status }) {
  const updates = []
  const params = []
  if (name !== undefined) { updates.push('name = ?'); params.push(name) }
  if (objective !== undefined) { updates.push('objective = ?'); params.push(objective) }
  if (wave !== undefined) { updates.push('wave = ?'); params.push(wave) }
  if (dependsOn !== undefined) { updates.push('depends_on = ?'); params.push(dependsOn) }
  if (filesModified !== undefined) { updates.push('files_modified = ?'); params.push(filesModified) }
  if (status !== undefined) {
    assertStatus('plan', status)
    updates.push('status = ?')
    params.push(status)
  }
  if (updates.length === 0) return { changes: 0 }
  updates.push('updated_at = datetime(\'now\')')
  params.push(id)
  return db.prepare(`UPDATE plans SET ${updates.join(', ')} WHERE id = ?`).run(...params)
}

function deletePlan(db, id) {
  return db.prepare(`DELETE FROM plans WHERE id = ?`).run(id)
}

function listPlans(db, phaseId) {
  if (phaseId) {
    return db.prepare(`SELECT * FROM plans WHERE phase_id = ? ORDER BY id`).all(phaseId)
  }
  return db.prepare(`SELECT * FROM plans ORDER BY id`).all()
}

// Milestone CRUD - only create, get, getByVersion, update, list (used by commands)
function createMilestone(db, { name, version, status = 'draft' }) {
  assertStatus('milestone', status)
  return db.prepare(
    `INSERT INTO milestones (name, version, status) VALUES (?, ?, ?)`
  ).run(name, version, status)
}

function getMilestone(db, id) {
  return db.prepare(`SELECT * FROM milestones WHERE id = ?`).get(id)
}

function getMilestoneByVersion(db, version) {
  return db.prepare(`SELECT * FROM milestones WHERE version = ?`).get(version)
}

function updateMilestone(db, id, { name, version, status }) {
  const updates = []
  const params = []
  if (name !== undefined) { updates.push('name = ?'); params.push(name) }
  if (version !== undefined) { updates.push('version = ?'); params.push(version) }
  if (status !== undefined) {
    assertStatus('milestone', status)
    updates.push('status = ?')
    params.push(status)
  }
  if (updates.length === 0) return { changes: 0 }
  updates.push('updated_at = datetime(\'now\')')
  params.push(id)
  return db.prepare(`UPDATE milestones SET ${updates.join(', ')} WHERE id = ?`).run(...params)
}

function listMilestones(db) {
  return db.prepare(`SELECT * FROM milestones ORDER BY id`).all()
}

// KV ops - only set, get, delete, list (used by commands)
function kvSet(db, key, value) {
  return db.prepare(`INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value)
}

function kvGet(db, key) {
  const row = db.prepare(`SELECT value FROM kv WHERE key = ?`).get(key)
  return row ? row.value : undefined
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
  resolveStorePath,
  openStore,
  tx,
  PHASE_STATUS,
  PLAN_STATUS,
  MILESTONE_STATUS,
  assertStatus,
  // Phase CRUD (used by commands)
  createPhase,
  getPhase,
  getPhaseByNumber,
  getPhaseRowId,
  listPhasesByMilestone,
  getPhaseDependencies,
  setPhaseDependencies,
  updatePhaseStatus,
  updatePhase,
  deletePhase,
  listPhases,
  // Plan CRUD (used by commands)
  createPlan,
  getPlan,
  getPlanById,
  listPlansByPhase,
  updatePlanStatus,
  updatePlan,
  deletePlan,
  listPlans,
  // Milestone CRUD (used by commands)
  createMilestone,
  getMilestone,
  getMilestoneByVersion,
  getActiveMilestone,
  getMilestoneRowId,
  updateMilestone,
  listMilestones,
  // KV ops (used by commands)
  kvSet,
  kvGet,
  kvDelete,
  kvList,
  // Run events (used by commands)
  appendRunEvent
}