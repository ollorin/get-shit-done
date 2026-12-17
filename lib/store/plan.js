/**
 * lib/store/plan.js
 *
 * Plan CRUD operations with store-allocated IDs, FK validation, JSON arrays, and status validation.
 */

const { runInTransaction } = require('./transaction.js')
const { validateStatus, PLAN_STATUS } = require('./status.js')
const { StoreError, StatusValidationError, TransactionError } = require('./errors.js')

/**
 * Create a new plan
 * @param {object} db - better-sqlite3 database connection
 * @param {object} data - Plan data {phase_id, number, name, objective, wave, status, depends_on, files_modified}
 * @returns {number} New plan ID
 */
function createPlan(db, data) {
  validateStatus('plan_status', data.status || 'pending')

  // Validate phase exists
  const phase = db.prepare('SELECT id FROM phases WHERE id = ?').get(data.phase_id)
  if (!phase) {
    throw new StoreError(`Phase ${data.phase_id} not found`, 'PHASE_NOT_FOUND')
  }

  const now = Date.now()

  return runInTransaction(db, () => {
    const stmt = db.prepare(`
      INSERT INTO plans (phase_id, number, name, objective, wave, status, depends_on, files_modified, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const result = stmt.run(
      data.phase_id,
      data.number,
      data.name,
      data.objective,
      data.wave || 1,
      data.status || 'pending',
      data.depends_on || '[]',
      data.files_modified || '[]',
      now,
      now
    )
    return result.lastInsertRowid
  })
}

/**
 * Get plan by ID
 * @param {object} db - better-sqlite3 database connection
 * @param {number} id - Plan ID
 * @returns {object|null} Plan or null
 */
function getPlan(db, id) {
  const stmt = db.prepare('SELECT * FROM plans WHERE id = ?')
  return stmt.get(id) || null
}

/**
 * List plans by phase
 * @param {object} db - better-sqlite3 database connection
 * @param {number} phaseId - Phase ID
 * @returns {object[]} Array of plans
 */
function listPlansByPhase(db, phaseId) {
  const stmt = db.prepare('SELECT * FROM plans WHERE phase_id = ? ORDER BY number')
  return stmt.all(phaseId)
}

/**
 * Update plan status
 * @param {object} db - better-sqlite3 database connection
 * @param {number} id - Plan ID
 * @param {string} status - New status
 * @returns {boolean} True if updated
 */
function updatePlanStatus(db, id, status) {
  validateStatus('plan_status', status)
  const now = Date.now()

  return runInTransaction(db, () => {
    const stmt = db.prepare(`
      UPDATE plans SET status = ?, updated_at = ? WHERE id = ?
    `)
    const result = stmt.run(status, now, id)
    return result.changes > 0
  })
}

/**
 * Delete plan
 * @param {object} db - better-sqlite3 database connection
 * @param {number} id - Plan ID
 * @returns {boolean} True if deleted
 */
function deletePlan(db, id) {
  return runInTransaction(db, () => {
    const stmt = db.prepare('DELETE FROM plans WHERE id = ?')
    const result = stmt.run(id)
    return result.changes > 0
  })
}

module.exports = {
  createPlan,
  getPlan,
  listPlansByPhase,
  updatePlanStatus,
  deletePlan
}