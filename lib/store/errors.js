/**
 * lib/store/errors.js
 *
 * Custom error classes for the SQLite store module.
 * Each error carries enough context for debugging and for callers to handle specific failure modes.
 */

class StoreError extends Error {
  /**
   * @param {string} message - Human-readable error message
   * @param {string} code - Machine-readable error code
   * @param {Error} originalError - The original error that caused this (if wrapping)
   */
  constructor(message, code, originalError = null) {
    super(message)
    this.name = 'StoreError'
    this.code = code
    this.originalError = originalError
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, StoreError)
    }
  }
}

class StatusValidationError extends StoreError {
  /**
   * @param {string} fieldName - The field being validated (e.g., 'phase_status')
   * @param {string} invalidValue - The value that failed validation
   * @param {string[]} allowedValues - Array of allowed values
   */
  constructor(fieldName, invalidValue, allowedValues) {
    const message = `Invalid ${fieldName}: "${invalidValue}". Allowed values: ${allowedValues.join(', ')}`
    super(message, 'STATUS_VALIDATION_ERROR')
    this.name = 'StatusValidationError'
    this.fieldName = fieldName
    this.invalidValue = invalidValue
    this.allowedValues = allowedValues
  }
}

class TransactionError extends StoreError {
  /**
   * @param {string} message - Human-readable error message
   * @param {Error} originalError - The original error that caused this
   */
  constructor(message, originalError = null) {
    super(message, 'TRANSACTION_ERROR', originalError)
    this.name = 'TransactionError'
  }
}

class BusyTimeoutError extends TransactionError {
  /**
   * @param {string} message - Human-readable error message
   * @param {Error} originalError - The original SQLITE_BUSY error
   */
  constructor(message, originalError = null) {
    super(message, originalError)
    this.name = 'BusyTimeoutError'
    this.code = 'BUSY_TIMEOUT_ERROR'
  }
}

module.exports = {
  StoreError,
  StatusValidationError,
  TransactionError,
  BusyTimeoutError
}