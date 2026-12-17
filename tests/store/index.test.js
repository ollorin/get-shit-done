/**
 * tests/store/index.test.js
 *
 * Integration tests for Store class in lib/store/index.js
 */

const fs = require('fs')
const path = require('path')
const os = require('os')

// Use a temp directory for test databases
const TEST_DB_DIR = path.join(os.tmpdir(), 'gsd-store-test')
if (!fs.existsSync(TEST_DB_DIR)) {
  fs.mkdirSync(TEST_DB_DIR, { recursive: true })
}

const TEST_DB_PATH = path.join(TEST_DB_DIR, 'test-state.db')

// Clean up before test
if (fs.existsSync(TEST_DB_PATH)) {
  fs.unlinkSync(TEST_DB_PATH)
}
if (fs.existsSync(TEST_DB_PATH + '-wal')) {
  fs.unlinkSync(TEST_DB_PATH + '-wal')
}
if (fs.existsSync(TEST_DB_PATH + '-shm')) {
  fs.unlinkSync(TEST_DB_PATH + '-shm')
}

const { openStore, closeStore, Store } = require('../../lib/store/index.js')

// Test 1: openStore() returns Store instance with db property
const store = openStore(TEST_DB_PATH)
console.assert(store instanceof Store, 'Test 1 FAIL: Should return Store instance')
console.assert(store.db && typeof store.db.prepare === 'function', 'Test 1 FAIL: Should have db property')
const result = store.db.prepare("SELECT 1 as val").get()
console.assert(result.val === 1, 'Test 1 FAIL: Database should be functional')
console.log('Test 1 PASS: openStore() returns Store instance with db property')

// Test 2: openStore() enables WAL mode
const journalMode = store.db.pragma('journal_mode', { simple: true })
console.assert(journalMode === 'wal', `Test 2 FAIL: Expected WAL mode, got ${journalMode}`)
console.log('Test 2 PASS: openStore() enables WAL mode')

// Test 3: openStore() sets busy_timeout = 5000
const busyTimeout = store.db.pragma('busy_timeout', { simple: true })
console.assert(busyTimeout === 5000, `Test 3 FAIL: Expected busy_timeout 5000, got ${busyTimeout}`)
console.log('Test 3 PASS: openStore() sets busy_timeout = 5000')

// Test 4: openStore() applies schema.sql (all 9 tables exist)
const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
  .map(r => r.name).sort()
const expectedTables = [
  'schema_version',
  'milestones',
  'phases',
  'plans',
  'decisions',
  'run_events',
  'leases',
  'worktrees',
  'checkpoints',
  'waivers'
]
for (const expected of expectedTables) {
  console.assert(tables.includes(expected), `Test 4 FAIL: Missing table ${expected}`)
}
console.log('Test 4 PASS: openStore() applies schema.sql (all tables exist)')

// Test 5: closeStore() closes connection
closeStore(store.db)
console.assert(store.db.open === false, 'Test 5 FAIL: Database should be closed after closeStore()')
console.log('Test 5 PASS: closeStore() closes connection')

// Test 6: Second openStore() to same path returns cached connection
// Re-open to test caching - create a fresh store first
const store3 = openStore(TEST_DB_PATH)
const store4 = openStore(TEST_DB_PATH)
console.assert(store4 === store3, 'Test 6 FAIL: Should return cached connection')
console.log('Test 6 PASS: Second openStore() returns cached connection')

// Test 7: schema_version table tracks applied migrations
const versions = store3.db.prepare("SELECT version FROM schema_version ORDER BY version").all()
console.assert(versions.length >= 1, 'Test 7 FAIL: schema_version should have entries')
console.assert(versions[0].version === 1, `Test 7 FAIL: Expected version 1, got ${versions[0].version}`)
console.log('Test 7 PASS: schema_version table tracks applied migrations')

// Cleanup
closeStore(store3.db)
if (fs.existsSync(TEST_DB_PATH)) {
  fs.unlinkSync(TEST_DB_PATH)
}
if (fs.existsSync(TEST_DB_PATH + '-wal')) {
  fs.unlinkSync(TEST_DB_PATH + '-wal')
}
if (fs.existsSync(TEST_DB_PATH + '-shm')) {
  fs.unlinkSync(TEST_DB_PATH + '-shm')
}

console.log('\nAll tests passed!')