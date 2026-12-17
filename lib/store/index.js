const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')
const Database = require('better-sqlite3')

const SCHEMA_PATH = path.join(__dirname, 'schema.sql')

const PHASE_STATUS = ['pending', 'in_progress', 'completed', 'blocked', 'failed', 'gaps_found', 'human_needed']
const PLAN_STATUS = ['pending', 'in_progress', 'completed', 'blocked', 'failed']
const MILESTONE_STATUS = ['draft', 'active', 'completed', 'archived']

function resolveStorePath(cwd = process.cwd()) {
  try {
    const commonDir = execSync('git rev-parse --git-common-dir', {
      cwd,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore']
    }).trim()
    const resolvedCommonDir = path.resolve(cwd, commonDir)
    const dbPath = path.join(resolvedCommonDir, 'gsd-state.db')
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    return dbPath
  } catch {
    const dbPath = path.join(cwd, '.planning', 'state.db')
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    return dbPath
  }
}

function openStore(cwd) {
  const dbPath = resolveStorePath(cwd)
  const db = new Database(dbPath)

  db.pragma('journal_mode = WAL')
  db.pragma('busy_timeout = 5000')
  db.pragma('foreign_keys = ON')

  const userVersion = db.pragma('user_version', { simple: true })
  if (userVersion === 0) {
    const schema = fs.readFileSync(SCHEMA_PATH, 'utf-8')
    db.exec(schema)
    db.pragma('user_version = 1')
  }

  return db
}

function tx(db, fn) {
  return db.transaction(fn).immediate()
}

function assertStatus(kind, value) {
  const allowed = kind === 'phase' ? PHASE_STATUS : kind === 'plan' ? PLAN_STATUS : MILESTONE_STATUS
  if (!allowed.includes(value)) {
    const err = new Error(`Invalid ${kind} status: ${value}`)
    err.code = 'BAD_STATUS'
    throw err
  }
}

module.exports = {
  resolveStorePath,
  openStore,
  tx,
  PHASE_STATUS,
  PLAN_STATUS,
  MILESTONE_STATUS,
  assertStatus
}