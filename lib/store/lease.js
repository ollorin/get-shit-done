/**
 * lib/store/lease.js
 *
 * Lease CRUD operations with UNIQUE constraint enforcement and TTL checking.
 */

const { runInTransaction } = require('./transaction.js')
const { StoreError } = require('./errors.js')

/**
 * Acquire a lease
 * @param {object} db - better-sqlite3 database connection
 * @param {object} data - Lease data {agent_id, role, phase_id, plan_id, ttl_ms}
 * @returns {number} New lease ID
 */
function acquireLease(db, data) {
  if (!data.agent_id || !data.role || !data.phase_id) {
    throw new StoreError('agent_id, role, and phase_id are required', 'MISSING_LEASE_FIELDS')
  }

  const now = Date.now()
  const ttl = data.ttl_ms || 3600000 // 1 hour default
  const expires_at = now + ttl

  return runInTransaction(db, () => {
    // Check for existing active lease
    const existing = db.prepare(`
      SELECT id FROM leases
      WHERE phase_id = ? AND plan_id = ? AND role = ? AND expires_at > ?
    `).get(data.phase_id, data.plan_id || null, data.role, now)

    if (existing) {
      throw new StoreError(`Lease already held for phase ${data.phase_id}, role ${data.role}`, 'LEASE_HELD')
    }

    const stmt = db.prepare(`
      INSERT INTO leases (agent_id, role, phase_id, plan_id, acquired_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    const result = stmt.run(data.agent_id, data.role, data.phase_id, data.plan_id || null, now, expires_at)
    return result.lastInsertRowid
  })
}

/**
 * Release a lease by ID
 * @param {object} db - better-sqlite3 database connection
 * @param {number} id - Lease ID
 * @returns {boolean} True if released
 */
function releaseLease(db, id) {
  return runInTransaction(db, () => {
    const stmt = db.prepare('DELETE FROM leases WHERE id = ?')
    const result = stmt.run(id)
    return result.changes > 0
  })
}

/**
 * Release lease by agent and phase
 * @param {object} db - better-sqlite3 database connection
 * @param {string} agentId - Agent ID
 * @param {number} phaseId - Phase ID
 * @returns {number} Number of leases released
 */
function releaseLeasesByAgent(db, agentId, phaseId) {
  return runInTransaction(db, () => {
    const stmt = db.prepare('DELETE FROM leases WHERE agent_id = ? AND phase_id = ?')
    const result = stmt.run(agentId, phaseId)
    return result.changes
  })
}

/**
 * Check if lease is active (not expired)
 * @param {object} db - better-sqlite3 database connection
 * @param {number} id - Lease ID
 * @returns {boolean} True if active
 */
function isLeaseActive(db, id) {
  const now = Date.now()
  const stmt = db.prepare('SELECT expires_at FROM leases WHERE id = ?')
  const lease = stmt.get(id)
  return lease ? lease.expires_at > now : false
}

/**
 * Get active lease for phase/plan/role
 * @param {object} db - better-sqlite3 database connection
 * @param {number} phaseId - Phase ID
 * @param {number|null} planId - Plan ID
 * @param {string} role - Role
 * @returns {object|null} Lease or null
 */
function getActiveLease(db, phaseId, planId, role) {
  const now = Date.now()
  const stmt = db.prepare(`
    SELECT * FROM leases
    WHERE phase_id = ? AND plan_id = ? AND role = ? AND expires_at > ?
  `)
  return stmt.get(phaseId, planId || null, role, now) || null
}

/**
 * Clean up expired leases
 * @param {object} db - better-sqlite3 database connection
 * @returns {number} Number of leases cleaned up
 */
function cleanupExpiredLeases(db) {
  const now = Date.now()
  return runInTransaction(db, () => {
    const stmt = db.prepare('DELETE FROM leases WHERE expires_at <= ?')
    const result = stmt.run(now)
    return result.changes
  })
}

module.exports = {
  acquireLease,
  releaseLease,
  releaseLeasesByAgent,
  isLeaseActive,
  getActiveLease,
  cleanupExpiredLeases
}