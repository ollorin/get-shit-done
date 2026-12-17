/**
 * lib/store/decision.js
 *
 * Decision CRUD operations with store-allocated IDs and kind/source validation.
 */

const { runInTransaction } = require('./transaction.js')
const { StoreError } = require('./errors.js')

const DECISION_KINDS = Object.freeze(['assumption', 'decision', 'technical', 'architectural'])
const DECISION_SOURCES = Object.freeze(['prd', 'context', 'review', 'ruling', 'incident', 'ad_hoc'])
const REVERSIBILITY = Object.freeze(['cheap', 'costly'])

function validateDecisionKind(kind) {
  if (!DECISION_KINDS.includes(kind)) {
    throw new StoreError(`Invalid decision kind: ${kind}. Allowed: ${DECISION_KINDS.join(', ')}`, 'INVALID_DECISION_KIND')
  }
}

function validateDecisionSource(source) {
  if (!DECISION_SOURCES.includes(source)) {
    throw new StoreError(`Invalid decision source: ${source}. Allowed: ${DECISION_SOURCES.join(', ')}`, 'INVALID_DECISION_SOURCE')
  }
}

function validateReversibility(reversibility) {
  if (!REVERSIBILITY.includes(reversibility)) {
    throw new StoreError(`Invalid reversibility: ${reversibility}. Allowed: ${REVERSIBILITY.join(', ')}`, 'INVALID_REVERSIBILITY')
  }
}

/**
 * Create a new decision
 * @param {object} db - better-sqlite3 database connection
 * @param {object} data - Decision data {kind, source, question, answer, reversibility, phase_id}
 * @returns {number} New decision ID
 */
function createDecision(db, data) {
  validateDecisionKind(data.kind)
  validateDecisionSource(data.source)
  validateReversibility(data.reversibility)

  // Validate phase exists
  const phase = db.prepare('SELECT id FROM phases WHERE id = ?').get(data.phase_id)
  if (!phase) {
    throw new StoreError(`Phase ${data.phase_id} not found`, 'PHASE_NOT_FOUND')
  }

  const now = Date.now()

  return runInTransaction(db, () => {
    const stmt = db.prepare(`
      INSERT INTO decisions (kind, source, question, answer, reversibility, phase_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    const result = stmt.run(data.kind, data.source, data.question, data.answer, data.reversibility, data.phase_id, now)
    return result.lastInsertRowid
  })
}

/**
 * Get decision by ID
 * @param {object} db - better-sqlite3 database connection
 * @param {number} id - Decision ID
 * @returns {object|null} Decision or null
 */
function getDecision(db, id) {
  const stmt = db.prepare('SELECT * FROM decisions WHERE id = ?')
  return stmt.get(id) || null
}

/**
 * List decisions by phase
 * @param {object} db - better-sqlite3 database connection
 * @param {number} phaseId - Phase ID
 * @returns {object[]} Array of decisions
 */
function listDecisionsByPhase(db, phaseId) {
  const stmt = db.prepare('SELECT * FROM decisions WHERE phase_id = ? ORDER BY created_at')
  return stmt.all(phaseId)
}

/**
 * Delete decision
 * @param {object} db - better-sqlite3 database connection
 * @param {number} id - Decision ID
 * @returns {boolean} True if deleted
 */
function deleteDecision(db, id) {
  return runInTransaction(db, () => {
    const stmt = db.prepare('DELETE FROM decisions WHERE id = ?')
    const result = stmt.run(id)
    return result.changes > 0
  })
}

module.exports = {
  createDecision,
  getDecision,
  listDecisionsByPhase,
  deleteDecision,
  DECISION_KINDS,
  DECISION_SOURCES,
  REVERSIBILITY
}