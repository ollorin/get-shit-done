const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const Database = require('better-sqlite3')

// Append-only: entry N upgrades user_version N-1 to N. Never edit an applied entry.
// v1 is the baseline schema; its status CHECK lists must equal STATUS below (pinned by a test).
const MIGRATIONS = [
  `
CREATE TABLE milestones (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','active','completed','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX one_active_milestone ON milestones(status) WHERE status = 'active';

CREATE TABLE phases (
  id TEXT PRIMARY KEY,
  milestone_id INTEGER NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','in_progress','completed','blocked','failed','gaps_found','human_needed')),
  depends_on TEXT NOT NULL DEFAULT '[]',
  risk_domains TEXT NOT NULL DEFAULT '[]',
  rigour TEXT NOT NULL DEFAULT 'standard',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_phases_milestone_id ON phases(milestone_id);

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  phase_id TEXT NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  objective TEXT NOT NULL,
  wave INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('pending','in_progress','completed','blocked','failed')),
  depends_on TEXT NOT NULL DEFAULT '[]',
  files_modified TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_plans_phase_id ON plans(phase_id);

CREATE TABLE decisions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('decision','assumption','rework')),
  source TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  reversibility TEXT NOT NULL,
  phase_id TEXT REFERENCES phases(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE run_events (
  id INTEGER PRIMARY KEY,
  event_type TEXT NOT NULL,
  phase_id TEXT REFERENCES phases(id) ON DELETE SET NULL,
  plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_run_events_phase_id ON run_events(phase_id);

CREATE TABLE kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  `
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
      db.exec(sql)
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
