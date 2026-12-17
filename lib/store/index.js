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

function getRunEvents(db, { phaseId = null, planId = null, eventType = null, limit = 100, offset = 0 } = {}) {
  const conditions = []
  const params = []
  if (phaseId !== null) { conditions.push('phase_id = ?'); params.push(phaseId) }
  if (planId !== null) { conditions.push('plan_id = ?'); params.push(planId) }
  if (eventType !== null) { conditions.push('event_type = ?'); params.push(eventType) }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  params.push(limit, offset)
  return db.prepare(
    `SELECT * FROM run_events ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).all(...params)
}

// Decisions CRUD
function createDecision(db, { id, kind, source, question, answer, reversibility, phaseId = null }) {
  return db.prepare(
    `INSERT INTO decisions (id, kind, source, question, answer, reversibility, phase_id) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, kind, source, question, answer, reversibility, phaseId)
}

function getDecision(db, id) {
  return db.prepare(`SELECT rowid, * FROM decisions WHERE id = ?`).get(id)
}

function getDecisionById(db, id) {
  const decision = db.prepare(`SELECT rowid, * FROM decisions WHERE id = ?`).get(id)
  if (!decision) {
    const err = new Error(`Decision not found: ${id}`)
    err.code = 'DECISION_NOT_FOUND'
    throw err
  }
  return decision
}

function listDecisions(db, { phaseId = null, kind = null } = {}) {
  const conditions = []
  const params = []
  if (phaseId !== null) { conditions.push('phase_id = ?'); params.push(phaseId) }
  if (kind !== null) { conditions.push('kind = ?'); params.push(kind) }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  return db.prepare(
    `SELECT * FROM decisions ${where} ORDER BY created_at DESC`
  ).all(...params)
}

function updateDecision(db, id, { kind, source, question, answer, reversibility, phaseId, status } = {}) {
  const updates = []
  const params = []
  if (kind !== undefined) { updates.push('kind = ?'); params.push(kind) }
  if (source !== undefined) { updates.push('source = ?'); params.push(source) }
  if (question !== undefined) { updates.push('question = ?'); params.push(question) }
  if (answer !== undefined) { updates.push('answer = ?'); params.push(answer) }
  if (reversibility !== undefined) { updates.push('reversibility = ?'); params.push(reversibility) }
  if (phaseId !== undefined) { updates.push('phase_id = ?'); params.push(phaseId) }
  if (status !== undefined) { updates.push('status = ?'); params.push(status) }
  if (updates.length === 0) return { changes: 0 }
  params.push(id)
  return db.prepare(`UPDATE decisions SET ${updates.join(', ')} WHERE id = ?`).run(...params)
}

// Leases CRUD
function createLease(db, { agentId, role, phaseId, planId = null, expiresAt, acquiredAt = new Date().toISOString() }) {
  return db.prepare(
    `INSERT INTO leases (agent_id, role, phase_id, plan_id, acquired_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(agentId, role, phaseId, planId, acquiredAt, expiresAt)
}

function getLease(db, id) {
  return db.prepare(`SELECT * FROM leases WHERE id = ?`).get(id)
}

function deleteLease(db, id) {
  return db.prepare(`DELETE FROM leases WHERE id = ?`).run(id)
}

function listLeases(db, { phaseId = null, planId = null, agentId = null, role = null, activeOnly = false } = {}) {
  const conditions = []
  const params = []
  if (phaseId !== null) { conditions.push('phase_id = ?'); params.push(phaseId) }
  if (planId !== null) { conditions.push('plan_id = ?'); params.push(planId) }
  if (agentId !== null) { conditions.push('agent_id = ?'); params.push(agentId) }
  if (role !== null) { conditions.push('role = ?'); params.push(role) }
  if (activeOnly) { conditions.push('expires_at > datetime(\'now\')') }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  return db.prepare(
    `SELECT * FROM leases ${where} ORDER BY acquired_at DESC`
  ).all(...params)
}

function cleanupExpiredLeases(db) {
  return db.prepare(`DELETE FROM leases WHERE expires_at <= datetime('now')`).run()
}

// Waivers CRUD
function createWaiver(db, { phaseId, step, reason, approver, createdAt = new Date().toISOString() }) {
  return db.prepare(
    `INSERT INTO waivers (phase_id, step, reason, approver, created_at) VALUES (?, ?, ?, ?, ?)`
  ).run(phaseId, step, reason, approver, createdAt)
}

function listWaivers(db, { phaseId = null } = {}) {
  const conditions = []
  const params = []
  if (phaseId !== null) { conditions.push('phase_id = ?'); params.push(phaseId) }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  return db.prepare(
    `SELECT * FROM waivers ${where} ORDER BY created_at DESC`
  ).all(...params)
}

// Checkpoints CRUD
function upsertCheckpoint(db, { phaseId, planId = null, step, status, data = '{}', createdAt = new Date().toISOString() }) {
  return db.prepare(
    `INSERT INTO checkpoints (phase_id, plan_id, step, status, data, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(phase_id, plan_id, step) DO UPDATE SET status = excluded.status, data = excluded.data, created_at = excluded.created_at`
  ).run(phaseId, planId, step, status, data, createdAt)
}

function getCheckpoint(db, { phaseId, planId = null, step }) {
  const conditions = ['phase_id = ?', 'step = ?']
  const params = [phaseId, step]
  if (planId !== null) {
    conditions.push('plan_id = ?')
    params.push(planId)
  } else {
    conditions.push('plan_id IS NULL')
  }
  const where = conditions.join(' AND ')
  return db.prepare(`SELECT * FROM checkpoints WHERE ${where}`).get(...params)
}

function listCheckpoints(db, { phaseId = null, planId = null, status = null } = {}) {
  const conditions = []
  const params = []
  if (phaseId !== null) { conditions.push('phase_id = ?'); params.push(phaseId) }
  if (planId !== null) { conditions.push('plan_id = ?'); params.push(planId) }
  if (status !== null) { conditions.push('status = ?'); params.push(status) }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  return db.prepare(
    `SELECT * FROM checkpoints ${where} ORDER BY created_at DESC`
  ).all(...params)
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
  appendRunEvent,
  getRunEvents,
  // Decisions CRUD (used by commands)
  createDecision,
  getDecision,
  getDecisionById,
  listDecisions,
  updateDecision,
  // Leases CRUD (used by commands)
  createLease,
  getLease,
  deleteLease,
  listLeases,
  cleanupExpiredLeases,
  // Waivers CRUD (used by commands)
  createWaiver,
  listWaivers,
  // Checkpoints CRUD (used by commands)
  upsertCheckpoint,
  getCheckpoint,
  listCheckpoints
}