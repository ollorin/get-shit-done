/**
 * lib/store/status.js
 *
 * Status allow-lists and validation for the SQLite store module.
 * Hard-coded status values per PRD requirement - synonyms rejected, never folded.
 */

const {
  StatusValidationError
} = require('./errors.js')

/**
 * Phase status allow-list
 * @type {string[]}
 */
const PHASE_STATUS = Object.freeze([
  'pending',
  'in_progress',
  'completed',
  'blocked',
  'failed',
  'gaps_found',
  'human_needed'
])

/**
 * Plan status allow-list
 * @type {string[]}
 */
const PLAN_STATUS = Object.freeze([
  'pending',
  'in_progress',
  'completed',
  'blocked',
  'failed'
])

/**
 * Milestone status allow-list
 * @type {string[]}
 */
const MILESTONE_STATUS = Object.freeze([
  'draft',
  'active',
  'completed',
  'archived'
])

/**
 * Validate a status value against the appropriate allow-list
 * @param {string} fieldName - The field being validated (e.g., 'phase_status', 'plan_status', 'milestone_status')
 * @param {string} value - The value to validate
 * @throws {StatusValidationError} If value is not in the allow-list
 */
function validateStatus(fieldName, value) {
  let allowedValues

  switch (fieldName) {
    case 'phase_status':
      allowedValues = PHASE_STATUS
      break
    case 'plan_status':
      allowedValues = PLAN_STATUS
      break
    case 'milestone_status':
      allowedValues = MILESTONE_STATUS
      break
    default:
      throw new Error(`Unknown status field: ${fieldName}`)
  }

  if (!allowedValues.includes(value)) {
    throw new StatusValidationError(fieldName, value, allowedValues)
  }
}

module.exports = {
  PHASE_STATUS,
  PLAN_STATUS,
  MILESTONE_STATUS,
  validateStatus
}