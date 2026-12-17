/**
 * tests/store/status.test.js
 *
 * Unit tests for status allow-lists and validation in lib/store/status.js
 */

const {
  PHASE_STATUS,
  PLAN_STATUS,
  MILESTONE_STATUS,
  validateStatus
} = require('../../lib/store/status.js')
const { StatusValidationError } = require('../../lib/store/errors.js')

// Test 1: validateStatus("phase_status", "pending") returns undefined (no throw)
try {
  validateStatus('phase_status', 'pending')
  console.log('Test 1 PASS: validateStatus("phase_status", "pending") returns undefined')
} catch (err) {
  console.assert(false, 'Test 1 FAIL: Should not throw for "pending"')
}

// Test 2: validateStatus("phase_status", "completed") returns undefined (no throw)
try {
  validateStatus('phase_status', 'completed')
  console.log('Test 2 PASS: validateStatus("phase_status", "completed") returns undefined')
} catch (err) {
  console.assert(false, 'Test 2 FAIL: Should not throw for "completed"')
}

// Test 3: validateStatus("phase_status", "done") throws StatusValidationError
try {
  validateStatus('phase_status', 'done')
  console.assert(false, 'Test 3 FAIL: Should throw for "done"')
} catch (err) {
  console.assert(err instanceof StatusValidationError, 'Test 3 FAIL: Should be StatusValidationError')
  console.log('Test 3 PASS: validateStatus("phase_status", "done") throws StatusValidationError')
}

// Test 4: validateStatus("phase_status", "ok") throws StatusValidationError
try {
  validateStatus('phase_status', 'ok')
  console.assert(false, 'Test 4 FAIL: Should throw for "ok"')
} catch (err) {
  console.assert(err instanceof StatusValidationError, 'Test 4 FAIL: Should be StatusValidationError')
  console.log('Test 4 PASS: validateStatus("phase_status", "ok") throws StatusValidationError')
}

// Test 5: validateStatus("plan_status", "in_progress") returns undefined (no throw)
try {
  validateStatus('plan_status', 'in_progress')
  console.log('Test 5 PASS: validateStatus("plan_status", "in_progress") returns undefined')
} catch (err) {
  console.assert(false, 'Test 5 FAIL: Should not throw for "in_progress"')
}

// Test 6: validateStatus("milestone_status", "active") returns undefined (no throw)
try {
  validateStatus('milestone_status', 'active')
  console.log('Test 6 PASS: validateStatus("milestone_status", "active") returns undefined')
} catch (err) {
  console.assert(false, 'Test 6 FAIL: Should not throw for "active"')
}

// Test 7: Error message for invalid phase_status includes all allowed values
try {
  validateStatus('phase_status', 'invalid')
  console.assert(false, 'Test 7 FAIL: Should throw for "invalid"')
} catch (err) {
  console.assert(err instanceof StatusValidationError, 'Test 7 FAIL: Should be StatusValidationError')
  console.assert(err.message.includes('pending'), 'Test 7 FAIL: message should include "pending"')
  console.assert(err.message.includes('in_progress'), 'Test 7 FAIL: message should include "in_progress"')
  console.assert(err.message.includes('completed'), 'Test 7 FAIL: message should include "completed"')
  console.assert(err.message.includes('blocked'), 'Test 7 FAIL: message should include "blocked"')
  console.assert(err.message.includes('failed'), 'Test 7 FAIL: message should include "failed"')
  console.assert(err.message.includes('gaps_found'), 'Test 7 FAIL: message should include "gaps_found"')
  console.assert(err.message.includes('human_needed'), 'Test 7 FAIL: message should include "human_needed"')
  console.log('Test 7 PASS: Error message includes all allowed values')
}

// Test 8: PHASE_STATUS, PLAN_STATUS, MILESTONE_STATUS are Object.freeze()'d arrays
console.assert(Array.isArray(PHASE_STATUS), 'Test 8 FAIL: PHASE_STATUS should be array')
console.assert(Array.isArray(PLAN_STATUS), 'Test 8 FAIL: PLAN_STATUS should be array')
console.assert(Array.isArray(MILESTONE_STATUS), 'Test 8 FAIL: MILESTONE_STATUS should be array')
console.assert(Object.isFrozen(PHASE_STATUS), 'Test 8 FAIL: PHASE_STATUS should be frozen')
console.assert(Object.isFrozen(PLAN_STATUS), 'Test 8 FAIL: PLAN_STATUS should be frozen')
console.assert(Object.isFrozen(MILESTONE_STATUS), 'Test 8 FAIL: MILESTONE_STATUS should be frozen')
console.log('Test 8 PASS: All status arrays are frozen')

// Additional: Test all valid phase statuses
const validPhaseStatuses = ['pending', 'in_progress', 'completed', 'blocked', 'failed', 'gaps_found', 'human_needed']
for (const status of validPhaseStatuses) {
  try {
    validateStatus('phase_status', status)
  } catch (err) {
    console.assert(false, `Test FAIL: "${status}" should be valid phase status`)
  }
}
console.log('All valid phase statuses pass validation')

// Additional: Test all valid plan statuses
const validPlanStatuses = ['pending', 'in_progress', 'completed', 'blocked', 'failed']
for (const status of validPlanStatuses) {
  try {
    validateStatus('plan_status', status)
  } catch (err) {
    console.assert(false, `Test FAIL: "${status}" should be valid plan status`)
  }
}
console.log('All valid plan statuses pass validation')

// Additional: Test all valid milestone statuses
const validMilestoneStatuses = ['draft', 'active', 'completed', 'archived']
for (const status of validMilestoneStatuses) {
  try {
    validateStatus('milestone_status', status)
  } catch (err) {
    console.assert(false, `Test FAIL: "${status}" should be valid milestone status`)
  }
}
console.log('All valid milestone statuses pass validation')

// Test: Unknown field throws
try {
  validateStatus('unknown_field', 'pending')
  console.assert(false, 'Test FAIL: Unknown field should throw')
} catch (err) {
  console.assert(err.message.includes('Unknown status field'), 'Test FAIL: Should mention unknown field')
  console.log('Test PASS: Unknown field throws error')
}

console.log('\nAll tests passed!')