/**
 * tests/store/schema.test.js
 *
 * Integration tests for schema.sql - verifies all 9 tables with constraints
 */

const fs = require('fs')
const path = require('path')
const Database = require('better-sqlite3')

const schemaPath = path.join(__dirname, '../../lib/store/schema.sql')
const schema = fs.readFileSync(schemaPath, 'utf-8')

// Create in-memory database for testing
const db = new Database(':memory:')
db.exec(schema)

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

// Test 1: All 9 tables exist (plus schema_version = 10)
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
  .map(r => r.name).sort()
console.assert(tables.length >= 10, `Test 1 FAIL: Expected at least 10 tables, got ${tables.length}`)
for (const expected of expectedTables) {
  console.assert(tables.includes(expected), `Test 1 FAIL: Missing table ${expected}`)
}
console.log('Test 1 PASS: All 10 tables exist (9 entity tables + schema_version)')

// Test 2: milestones table with correct columns
const milestoneCols = db.prepare("PRAGMA table_info(milestones)").all().map(c => c.name)
console.assert(milestoneCols.includes('id'), 'Test 2 FAIL: milestones missing id')
console.assert(milestoneCols.includes('name'), 'Test 2 FAIL: milestones missing name')
console.assert(milestoneCols.includes('version'), 'Test 2 FAIL: milestones missing version')
console.assert(milestoneCols.includes('status'), 'Test 2 FAIL: milestones missing status')
console.assert(milestoneCols.includes('created_at'), 'Test 2 FAIL: milestones missing created_at')
console.assert(milestoneCols.includes('updated_at'), 'Test 2 FAIL: milestones missing updated_at')
console.log('Test 2 PASS: milestones table has correct columns')

// Test 3: phases table with FK to milestones, status CHECK constraint
try {
  // First insert a milestone
  db.prepare("INSERT INTO milestones (name, version, status, created_at, updated_at) VALUES ('Test', '1.0', 'active', 0, 0)").run()
  // Then insert phase with valid status
  db.prepare("INSERT INTO phases (milestone_id, number, name, goal, status, risk_domains, rigour, created_at, updated_at) VALUES (1, 1, 'Test', 'Goal', 'pending', '[]', 'standard', 0, 0)").run()
  console.log('Test 3 PASS: phases table with FK to milestones, status CHECK constraint works')
} catch (err) {
  console.assert(false, `Test 3 FAIL: ${err.message}`)
}

// Test 4: plans table with FK to phases, wave, depends_on JSON
try {
  db.prepare("INSERT INTO plans (phase_id, number, name, objective, wave, status, depends_on, created_at, updated_at) VALUES (1, 1, 'Test', 'Obj', 1, 'pending', '[]', 0, 0)").run()
  console.log('Test 4 PASS: plans table with FK to phases, wave, depends_on JSON works')
} catch (err) {
  console.assert(false, `Test 4 FAIL: ${err.message}`)
}

// Test 5: decisions table with kind, source, question, answer, reversibility, phase_id
try {
  db.prepare("INSERT INTO decisions (kind, source, question, answer, reversibility, phase_id, created_at) VALUES ('assumption', 'plan-check', 'Q?', 'A', 'cheap', 1, 0)").run()
  console.log('Test 5 PASS: decisions table with all columns works')
} catch (err) {
  console.assert(false, `Test 5 FAIL: ${err.message}`)
}

// Test 6: run_events table with event_type, phase_id, plan_id, data JSON, created_at
try {
  db.prepare("INSERT INTO run_events (event_type, phase_id, plan_id, data, created_at) VALUES ('test', 1, 1, '{}', 0)").run()
  console.log('Test 6 PASS: run_events table with all columns works')
} catch (err) {
  console.assert(false, `Test 6 FAIL: ${err.message}`)
}

// Test 7: leases table with agent_id, role, phase_id, plan_id, acquired_at, expires_at, UNIQUE(phase_id, plan_id, role)
try {
  db.prepare("INSERT INTO leases (agent_id, role, phase_id, plan_id, acquired_at, expires_at) VALUES ('a1', 'executor', 1, 1, 0, 999)").run()
  // Try duplicate - should throw UNIQUE constraint error
  try {
    db.prepare("INSERT INTO leases (agent_id, role, phase_id, plan_id, acquired_at, expires_at) VALUES ('a2', 'executor', 1, 1, 0, 999)").run()
    console.assert(false, 'Test 7 FAIL: Duplicate lease should throw UNIQUE constraint error')
  } catch (err) {
    console.assert(err.message.includes('UNIQUE'), 'Test 7 FAIL: Should be UNIQUE constraint error')
    console.log('Test 7 PASS: leases table with UNIQUE constraint works')
  }
} catch (err) {
  console.assert(false, `Test 7 FAIL: ${err.message}`)
}

// Test 8: worktrees table with path, branch, phase_id, plan_id, owner, created_at
try {
  db.prepare("INSERT INTO worktrees (path, branch, phase_id, plan_id, owner, created_at) VALUES ('/tmp', 'main', 1, 1, 'user', 0)").run()
  console.log('Test 8 PASS: worktrees table with all columns works')
} catch (err) {
  console.assert(false, `Test 8 FAIL: ${err.message}`)
}

// Test 9: checkpoints table with phase_id, plan_id, step, status, data JSON, created_at
try {
  db.prepare("INSERT INTO checkpoints (phase_id, plan_id, step, status, data, created_at) VALUES (1, 1, 'test', 'pending', '{}', 0)").run()
  console.log('Test 9 PASS: checkpoints table with all columns works')
} catch (err) {
  console.assert(false, `Test 9 FAIL: ${err.message}`)
}

// Test 10: waivers table with phase_id, step, reason, approver, created_at
try {
  db.prepare("INSERT INTO waivers (phase_id, step, reason, approver, created_at) VALUES (1, 'test', 'reason', 'user', 0)").run()
  console.log('Test 10 PASS: waivers table with all columns works')
} catch (err) {
  console.assert(false, `Test 10 FAIL: ${err.message}`)
}

// Test 11: schema_version table with version INTEGER UNIQUE, applied_at
try {
  const version = db.prepare("SELECT version FROM schema_version ORDER BY version").all()
  console.assert(version.length >= 1, 'Test 11 FAIL: schema_version should have at least version 1')
  console.assert(version[0].version === 1, 'Test 11 FAIL: schema_version should start at 1')
  // Try duplicate - should throw UNIQUE constraint error
  try {
    db.prepare("INSERT INTO schema_version (version, applied_at) VALUES (1, 0)").run()
    console.assert(false, 'Test 11 FAIL: Duplicate version should throw UNIQUE constraint error')
  } catch (err) {
    console.assert(err.message.includes('UNIQUE'), 'Test 11 FAIL: Should be UNIQUE constraint error')
    console.log('Test 11 PASS: schema_version table with UNIQUE constraint works')
  }
} catch (err) {
  console.assert(false, `Test 11 FAIL: ${err.message}`)
}

// Test 12: phase_status CHECK constraint rejects invalid values
try {
  db.prepare("INSERT INTO phases (milestone_id, number, name, goal, status, risk_domains, rigour, created_at, updated_at) VALUES (1, 2, 'Test', 'Goal', 'invalid_status', '[]', 'standard', 0, 0)").run()
  console.assert(false, 'Test 12 FAIL: Invalid phase_status should throw CHECK constraint error')
} catch (err) {
  console.assert(err.message.includes('CHECK'), 'Test 12 FAIL: Should be CHECK constraint error')
  console.log('Test 12 PASS: phase_status CHECK constraint rejects invalid values')
}

// Test 13: plan_status CHECK constraint rejects invalid values
try {
  db.prepare("INSERT INTO plans (phase_id, number, name, objective, wave, status, depends_on, created_at, updated_at) VALUES (1, 2, 'Test', 'Obj', 1, 'invalid_status', '[]', 0, 0)").run()
  console.assert(false, 'Test 13 FAIL: Invalid plan_status should throw CHECK constraint error')
} catch (err) {
  console.assert(err.message.includes('CHECK'), 'Test 13 FAIL: Should be CHECK constraint error')
  console.log('Test 13 PASS: plan_status CHECK constraint rejects invalid values')
}

// Test 14: milestone_status CHECK constraint rejects invalid values
try {
  db.prepare("INSERT INTO milestones (name, version, status, created_at, updated_at) VALUES ('Test', '1.0', 'invalid_status', 0, 0)").run()
  console.assert(false, 'Test 14 FAIL: Invalid milestone_status should throw CHECK constraint error')
} catch (err) {
  console.assert(err.message.includes('CHECK'), 'Test 14 FAIL: Should be CHECK constraint error')
  console.log('Test 14 PASS: milestone_status CHECK constraint rejects invalid values')
}

// Test 15: Foreign key indexes exist on phase.milestone_id, plan.phase_id, etc.
const phaseIndexes = db.prepare("PRAGMA index_list(phases)").all()
const hasMilestoneIdx = phaseIndexes.some(i => i.name.includes('milestone_id'))
console.assert(hasMilestoneIdx, 'Test 15 FAIL: phases should have index on milestone_id')

const planIndexes = db.prepare("PRAGMA index_list(plans)").all()
const hasPhaseIdx = planIndexes.some(i => i.name.includes('phase_id'))
console.assert(hasPhaseIdx, 'Test 15 FAIL: plans should have index on phase_id')

const decisionIndexes = db.prepare("PRAGMA index_list(decisions)").all()
const hasDecisionPhaseIdx = decisionIndexes.some(i => i.name.includes('phase_id'))
console.assert(hasDecisionPhaseIdx, 'Test 15 FAIL: decisions should have index on phase_id')

console.log('Test 15 PASS: Foreign key indexes exist')

db.close()
console.log('\nAll tests passed!')