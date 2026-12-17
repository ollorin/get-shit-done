/**
 * lib/store/runEvent.js
 *
 * Run event CRUD operations - atomic recording with state changes.
 */

const { runInTransaction } = require('./transaction.js')
const { StoreError } = require('./errors.js')

/**
 * Record a run event in the same transaction as a state change
 * @param {object} db - better-sqlite3 database connection
 * @param {object} data - Event data {event_type, phase_id, plan_id, data}
 * @returns {number} New event ID
 */
function recordRunEvent(db, data) {
  if (!data.event_type) {
    throw new StoreError('event_type is required', 'MISSING_EVENT_TYPE')
  }

  const now = Date.now()

  return runInTransaction(db, () => {
    const stmt = db.prepare(`
      INSERT INTO run_events (event_type, phase_id, plan_id, data, created_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    const result = stmt.run(
      data.event_type,
      data.phase_id || null,
      data.plan_id || null,
      JSON.stringify(data.data || {}),
      now
    )
    return result.lastInsertRowid
  })
}

/**
 * List run events with optional filters
 * @param {object} db - better-sqlite3 database connection
 * @param {object} filters - {phase_id, plan_id, event_type, limit, offset}
 * @returns {object[]} Array of run events
 */
function listRunEvents(db, filters = {}) {
  let sql = 'SELECT * FROM run_events WHERE 1=1'
  const params = []

  if (filters.phase_id) {
    sql += ' AND phase_id = ?'
    params.push(filters.phase_id)
  }
  if (filters.plan_id) {
    sql += ' AND plan_id = ?'
    params.push(filters.plan_id)
  }
  if (filters.event_type) {
    sql += ' AND event_type = ?'
    params.push(filters.event_type)
  }

  sql += ' ORDER BY created_at DESC'

  if (filters.limit) {
    sql += ' LIMIT ?'
    params.push(filters.limit)
  }
  if (filters.offset) {
    sql += ' OFFSET ?'
    params.push(filters.offset)
  }

  const stmt = db.prepare(sql)
  return stmt.all(...params)
}

/**
 * Get run events by phase
 * @param {object} db - better-sqlite3 database connection
 * @param {number} phaseId - Phase ID
 * @returns {object[]} Array of run events
 */
function getRunEventsByPhase(db, phaseId) {
  return listRunEvents(db, { phase_id: phaseId })
}

/**
 * Get run events by plan
 * @param {object} db - better-sqlite3 database connection
 * @param {number} planId - Plan ID
 * @returns {object[]} Array of run events
 */
function getRunEventsByPlan(db, planId) {
  return listRunEvents(db, { plan_id: planId })
}

module.exports = {
  recordRunEvent,
  listRunEvents,
  getRunEventsByPhase,
  getRunEventsByPlan
}