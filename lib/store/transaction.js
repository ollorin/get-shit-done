/**
 * lib/store/transaction.js
 *
 * Transaction helper using BEGIN IMMEDIATE for all write transactions.
 * Handles SQLITE_BUSY by throwing BusyTimeoutError.
 */

const { BusyTimeoutError, TransactionError } = require('./errors.js')

/**
 * Execute a function within a BEGIN IMMEDIATE transaction
 * @param {object} db - better-sqlite3 database connection
 * @param {function} fn - Function to execute within transaction
 * @returns {*} Return value of fn
 * @throws {BusyTimeoutError} On SQLITE_BUSY after timeout
 * @throws {TransactionError} On other transaction failures
 */
function runInTransaction(db, fn) {
  // Use explicit BEGIN IMMEDIATE / COMMIT / ROLLBACK pattern
  // better-sqlite3's db.transaction() uses DEFERRED by default
  db.prepare('BEGIN IMMEDIATE').run()

  try {
    const result = fn()
    db.prepare('COMMIT').run()
    return result
  } catch (err) {
    // Attempt rollback on any error
    try {
      db.prepare('ROLLBACK').run()
    } catch (rollbackErr) {
      // If rollback fails, we're in a bad state but original error is more important
      console.error('Rollback failed:', rollbackErr.message)
    }

    // Check for SQLITE_BUSY error
    if (err.code === 'SQLITE_BUSY' || (err.message && err.message.includes('database is locked'))) {
      throw new BusyTimeoutError('Transaction timed out: database is locked', err)
    }

    // Wrap other errors in TransactionError
    if (err instanceof TransactionError || err instanceof BusyTimeoutError) {
      throw err
    }

    throw new TransactionError('Transaction failed: ' + err.message, err)
  }
}

module.exports = {
  runInTransaction
}