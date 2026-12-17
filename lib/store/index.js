/**
 * lib/store/index.js
 *
 * SQLite store for project state management.
 * Follows knowledge-db.js patterns: WAL mode, busy timeout, schema versioning, connection caching.
 */

const fs = require('fs')
const path = require('path')
const Database = require('better-sqlite3')

const { runInTransaction } = require('./transaction.js')
const { validateStatus, PHASE_STATUS, PLAN_STATUS, MILESTONE_STATUS } = require('./status.js')
const { StoreError, StatusValidationError, TransactionError, BusyTimeoutError } = require('./errors.js')

// ─── Constants ─────────────────────────────────────────────────────────────────

const SCHEMA_VERSION = 1
const DB_CONNECTIONS = new Map()

// ─── Schema Loading ────────────────────────────────────────────────────────────

const SCHEMA_PATH = path.join(__dirname, 'schema.sql')

/**
 * Load schema from schema.sql file
 * @returns {string} Schema SQL
 */
function loadSchema() {
  return fs.readFileSync(SCHEMA_PATH, 'utf-8')
}

// ─── Migration System ──────────────────────────────────────────────────────────

/**
 * Get current schema version from database
 * @param {object} db - better-sqlite3 database connection
 * @returns {number} Current schema version
 */
function getCurrentVersion(db) {
  return db.pragma('user_version', { simple: true })
}

/**
 * Set schema version in database
 * @param {object} db - better-sqlite3 database connection
 * @param {number} version - Schema version to set
 */
function setVersion(db, version) {
  db.pragma(`user_version = ${version}`)
}

/**
 * Run database migrations
 * @param {object} db - better-sqlite3 database connection
 * @returns {number} Final schema version
 */
function migrateDatabase(db) {
  const currentVersion = getCurrentVersion(db)

  if (currentVersion === 0) {
    // Initial schema creation
    const schema = loadSchema()
    db.exec(schema)
    setVersion(db, SCHEMA_VERSION)
  }

  // Future migrations would go here as additive-only steps
  // using INSERT OR IGNORE into schema_version table

  return getCurrentVersion(db)
}

// ─── Store Class ───────────────────────────────────────────────────────────────

class Store {
  /**
   * @param {object} db - better-sqlite3 database connection
   * @param {string} dbPath - Path to database file
   */
  constructor(db, dbPath) {
    this.db = db
    this.dbPath = dbPath
  }

  /**
   * Execute a function within a BEGIN IMMEDIATE transaction
   * @param {function} fn - Function to execute within transaction
   * @returns {*} Return value of fn
   */
  runInTransaction(fn) {
    return runInTransaction(this.db, fn)
  }

  /**
   * Validate a status value
   * @param {string} fieldName - Field name (phase_status, plan_status, milestone_status)
   * @param {string} value - Value to validate
   */
  validateStatus(fieldName, value) {
    return validateStatus(fieldName, value)
  }

  /**
   * Close the database connection
   */
  close() {
    closeStore(this.db)
  }
}

// ─── Connection Management ─────────────────────────────────────────────────────

/**
 * Open or create store database
 * @param {string} dbPath - Path to database file
 * @returns {Store} Store instance
 */
function openStore(dbPath) {
  // Return cached connection if exists
  if (DB_CONNECTIONS.has(dbPath)) {
    return DB_CONNECTIONS.get(dbPath)
  }

  // Ensure directory exists
  const dbDir = path.dirname(dbPath)
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true })
  }

  // Open database
  const db = new Database(dbPath)

  // Configure SQLite pragmas (following knowledge-db.js pattern)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('cache_size = -10000')
  db.pragma('temp_store = MEMORY')
  db.pragma('busy_timeout = 5000')

  // Run migrations
  migrateDatabase(db)

  // Create Store instance
  const store = new Store(db, dbPath)

  // Cache connection
  DB_CONNECTIONS.set(dbPath, store)

  return store
}

/**
 * Close database connection
 * @param {object} db - better-sqlite3 database connection
 */
function closeStore(db) {
  if (!db) return

  // Find and remove from cache
  for (const [p, store] of DB_CONNECTIONS.entries()) {
    if (store.db === db) {
      DB_CONNECTIONS.delete(p)
      break
    }
  }

  // Close database
  try {
    db.close()
  } catch (err) {
    console.warn('Error closing database:', err.message)
  }
}

// ─── Exports ───────────────────────────────────────────────────────────────────

module.exports = {
  Store,
  openStore,
  closeStore,
  runInTransaction,
  validateStatus,
  PHASE_STATUS,
  PLAN_STATUS,
  MILESTONE_STATUS,
  StoreError,
  StatusValidationError,
  TransactionError,
  BusyTimeoutError
}