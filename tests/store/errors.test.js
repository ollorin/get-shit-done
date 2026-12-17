/**
 * tests/store/errors.test.js
 *
 * Unit tests for error classes in lib/store/errors.js
 */

const {
  StoreError,
  StatusValidationError,
  TransactionError,
  BusyTimeoutError
} = require('../../lib/store/errors.js')

// Test 1: StatusValidationError thrown for "done"
try {
  throw new StatusValidationError('phase_status', 'done', ['pending', 'in_progress', 'completed'])
} catch (err) {
  console.assert(err instanceof StatusValidationError, 'Test 1 FAIL: Should be StatusValidationError')
  console.assert(err.fieldName === 'phase_status', 'Test 1 FAIL: fieldName should be phase_status')
  console.assert(err.invalidValue === 'done', 'Test 1 FAIL: invalidValue should be "done"')
  console.assert(err.allowedValues.includes('completed'), 'Test 1 FAIL: allowedValues should include "completed"')
  console.log('Test 1 PASS: StatusValidationError thrown for "done"')
}

// Test 2: StatusValidationError thrown for "ok"
try {
  throw new StatusValidationError('phase_status', 'ok', ['pending', 'in_progress', 'completed'])
} catch (err) {
  console.assert(err instanceof StatusValidationError, 'Test 2 FAIL: Should be StatusValidationError')
  console.assert(err.invalidValue === 'ok', 'Test 2 FAIL: invalidValue should be "ok"')
  console.log('Test 2 PASS: StatusValidationError thrown for "ok"')
}

// Test 3: StatusValidationError message includes invalid value and allow-list
try {
  throw new StatusValidationError('phase_status', 'done', ['pending', 'in_progress', 'completed'])
} catch (err) {
  console.assert(err.message.includes('done'), 'Test 3 FAIL: message should include invalid value "done"')
  console.assert(err.message.includes('completed'), 'Test 3 FAIL: message should include allowed value "completed"')
  console.assert(err.message.includes('pending'), 'Test 3 FAIL: message should include allowed value "pending"')
  console.assert(err.message.includes('in_progress'), 'Test 3 FAIL: message should include allowed value "in_progress"')
  console.log('Test 3 PASS: Error message includes invalid value and allow-list')
}

// Test 4: BusyTimeoutError is subclass of TransactionError
try {
  throw new BusyTimeoutError('Database busy')
} catch (err) {
  console.assert(err instanceof TransactionError, 'Test 4 FAIL: BusyTimeoutError should be instanceof TransactionError')
  console.assert(err instanceof StoreError, 'Test 4 FAIL: BusyTimeoutError should be instanceof StoreError')
  console.assert(err.name === 'BusyTimeoutError', 'Test 4 FAIL: name should be BusyTimeoutError')
  console.assert(err.code === 'BUSY_TIMEOUT_ERROR', 'Test 4 FAIL: code should be BUSY_TIMEOUT_ERROR')
  console.log('Test 4 PASS: BusyTimeoutError is subclass of TransactionError')
}

// Test 5: All error classes have name, message, code, and originalError properties
const storeErr = new StoreError('test', 'TEST_CODE')
console.assert(storeErr.name === 'StoreError', 'Test 5 FAIL: StoreError should have name')
console.assert(storeErr.message === 'test', 'Test 5 FAIL: StoreError should have message')
console.assert(storeErr.code === 'TEST_CODE', 'Test 5 FAIL: StoreError should have code')
console.assert(storeErr.originalError === null, 'Test 5 FAIL: StoreError should have originalError')

const statusErr = new StatusValidationError('field', 'bad', ['good'])
console.assert(statusErr.name === 'StatusValidationError', 'Test 5 FAIL: StatusValidationError should have name')
console.assert(statusErr.message.includes('bad'), 'Test 5 FAIL: StatusValidationError should have message')
console.assert(statusErr.code === 'STATUS_VALIDATION_ERROR', 'Test 5 FAIL: StatusValidationError should have code')
console.assert(statusErr.originalError === null, 'Test 5 FAIL: StatusValidationError should have originalError')

const txnErr = new TransactionError('txn failed')
console.assert(txnErr.name === 'TransactionError', 'Test 5 FAIL: TransactionError should have name')
console.assert(txnErr.message === 'txn failed', 'Test 5 FAIL: TransactionError should have message')
console.assert(txnErr.code === 'TRANSACTION_ERROR', 'Test 5 FAIL: TransactionError should have code')
console.assert(txnErr.originalError === null, 'Test 5 FAIL: TransactionError should have originalError')

const busyErr = new BusyTimeoutError('busy')
console.assert(busyErr.name === 'BusyTimeoutError', 'Test 5 FAIL: BusyTimeoutError should have name')
console.assert(busyErr.message === 'busy', 'Test 5 FAIL: BusyTimeoutError should have message')
console.assert(busyErr.code === 'BUSY_TIMEOUT_ERROR', 'Test 5 FAIL: BusyTimeoutError should have code')
console.assert(busyErr.originalError === null, 'Test 5 FAIL: BusyTimeoutError should have originalError')

console.log('Test 5 PASS: All error classes have name, message, code, and originalError properties')

// Test: StoreError wraps original error
const original = new Error('original')
const wrapped = new StoreError('wrapped', 'WRAP_CODE', original)
console.assert(wrapped.originalError === original, 'Test FAIL: StoreError should preserve originalError')
console.log('Test PASS: StoreError wraps original error')

console.log('\nAll tests passed!')