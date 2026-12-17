const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const Database = require('better-sqlite3')

const SCHEMA_PATH = path.join(__dirname, 'schema.sql')
// Append-only: entry N upgrades user_version N-1 to N. Never edit an applied entry.
const MIGRATIONS = [
  () => fs.readFileSync(SCHEMA_PATH, 'utf-8'),
  () => `
    ALTER TABLE decisions ADD COLUMN data TEXT NOT NULL DEFAULT '{}';
    CREATE TABLE state_items (
      id INTEGER PRIMARY KEY,
      list TEXT NOT NULL CHECK (list IN ('decisions','blockers','metrics')),
      text TEXT NOT NULL
    );
  `
]

const STATUS = {
  phase: ['pending', 'in_progress', 'completed', 'blocked', 'failed', 'gaps_found', 'human_needed'],
  plan: ['pending', 'in_progress', 'completed', 'blocked', 'failed'],
  milestone: ['draft', 'active', 'completed', 'archived']
}

function fail(code, message) {
  return Object.assign(new Error(message), { code })
}

function resolveStorePath(cwd = process.cwd()) {
  let commonDir
  try {
    commonDir = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    throw fail('NOT_A_GIT_REPO', `GSD store needs a git repository: ${cwd}`)
  }
  return path.join(fs.realpathSync(path.resolve(cwd, commonDir)), 'gsd-state.db')
}

function migrate(db) {
  db.transaction(() => {
    const current = db.pragma('user_version', { simple: true })
    if (current > MIGRATIONS.length) {
      throw fail('STORE_TOO_NEW', `Store schema v${current} is newer than this GSD (v${MIGRATIONS.length})`)
    }
    MIGRATIONS.slice(current).forEach((sql, i) => {
      db.exec(sql())
      db.pragma(`user_version = ${current + i + 1}`)
    })
  }).immediate()
}

function openStore(cwd) {
  const db = new Database(resolveStorePath(cwd))
  try {
    db.pragma('busy_timeout = 5000')
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    migrate(db)
    return db
  } catch (e) {
    db.close()
    throw e
  }
}

function tx(db, fn) {
  return db.transaction(fn).immediate()
}

function assertStatus(kind, value) {
  const allowed = STATUS[kind]
  if (!allowed) throw fail('BAD_STATUS', `Unknown status kind: ${kind}`)
  if (!allowed.includes(value)) throw fail('BAD_STATUS', `Invalid ${kind} status: ${value}`)
}

module.exports = { resolveStorePath, openStore, tx, STATUS, assertStatus }
