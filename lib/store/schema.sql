-- lib/store/schema.sql
-- SQLite schema for GSD project state store
-- Natural keys: phases.id TEXT '62', plans.id TEXT '62-01', decisions.id TEXT 'D-12'
-- WAL mode with BEGIN IMMEDIATE transactions
-- Status values enforced by CHECK constraints matching index.js arrays

-- Milestones Table
CREATE TABLE IF NOT EXISTS milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','active','completed','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_milestones_status ON milestones(status);

-- Phases Table
CREATE TABLE IF NOT EXISTS phases (
  id TEXT PRIMARY KEY,
  milestone_id INTEGER NOT NULL REFERENCES milestones(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','in_progress','completed','blocked','failed','gaps_found','human_needed')),
  risk_domains TEXT NOT NULL DEFAULT '[]',
  rigour TEXT NOT NULL DEFAULT 'standard',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(milestone_id, id)
);
CREATE INDEX IF NOT EXISTS idx_phases_milestone_id ON phases(milestone_id);
CREATE INDEX IF NOT EXISTS idx_phases_status ON phases(status);

-- Plans Table
CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  phase_id TEXT NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  objective TEXT NOT NULL,
  wave INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('pending','in_progress','completed','blocked','failed')),
  depends_on TEXT NOT NULL DEFAULT '[]',
  files_modified TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(phase_id, id)
);
CREATE INDEX IF NOT EXISTS idx_plans_phase_id ON plans(phase_id);
CREATE INDEX IF NOT EXISTS idx_plans_status ON plans(status);
CREATE INDEX IF NOT EXISTS idx_plans_wave ON plans(wave);

-- Decisions Table
CREATE TABLE IF NOT EXISTS decisions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('decision','assumption','rework')),
  source TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  reversibility TEXT NOT NULL,
  phase_id INTEGER REFERENCES phases(rowid) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_decisions_phase_id ON decisions(phase_id);
CREATE INDEX IF NOT EXISTS idx_decisions_kind ON decisions(kind);

-- Run Events Table
CREATE TABLE IF NOT EXISTS run_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  phase_id INTEGER REFERENCES phases(rowid) ON DELETE SET NULL,
  plan_id INTEGER REFERENCES plans(rowid) ON DELETE SET NULL,
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_run_events_phase_id ON run_events(phase_id);
CREATE INDEX IF NOT EXISTS idx_run_events_plan_id ON run_events(plan_id);
CREATE INDEX IF NOT EXISTS idx_run_events_created_at ON run_events(created_at);
CREATE INDEX IF NOT EXISTS idx_run_events_event_type ON run_events(event_type);

-- Leases Table
CREATE TABLE IF NOT EXISTS leases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  role TEXT NOT NULL,
  phase_id INTEGER REFERENCES phases(rowid) ON DELETE CASCADE,
  plan_id INTEGER REFERENCES plans(rowid) ON DELETE CASCADE,
  acquired_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  UNIQUE(phase_id, plan_id, role)
);
CREATE INDEX IF NOT EXISTS idx_leases_phase_id ON leases(phase_id);
CREATE INDEX IF NOT EXISTS idx_leases_plan_id ON leases(plan_id);
CREATE INDEX IF NOT EXISTS idx_leases_agent_id ON leases(agent_id);
CREATE INDEX IF NOT EXISTS idx_leases_expires_at ON leases(expires_at);

-- Worktrees Table
CREATE TABLE IF NOT EXISTS worktrees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  branch TEXT NOT NULL,
  phase_id INTEGER REFERENCES phases(rowid) ON DELETE CASCADE,
  plan_id INTEGER REFERENCES plans(rowid) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_worktrees_phase_id ON worktrees(phase_id);
CREATE INDEX IF NOT EXISTS idx_worktrees_plan_id ON worktrees(plan_id);
CREATE INDEX IF NOT EXISTS idx_worktrees_owner ON worktrees(owner);

-- Checkpoints Table
CREATE TABLE IF NOT EXISTS checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phase_id INTEGER NOT NULL REFERENCES phases(rowid) ON DELETE CASCADE,
  plan_id INTEGER REFERENCES plans(rowid) ON DELETE CASCADE,
  step TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','running','completed','failed')),
  data TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(phase_id, plan_id, step)
);
CREATE INDEX IF NOT EXISTS idx_checkpoints_phase_id ON checkpoints(phase_id);
CREATE INDEX IF NOT EXISTS idx_checkpoints_plan_id ON checkpoints(plan_id);
CREATE INDEX IF NOT EXISTS idx_checkpoints_status ON checkpoints(status);

-- Waivers Table
CREATE TABLE IF NOT EXISTS waivers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phase_id INTEGER NOT NULL REFERENCES phases(rowid) ON DELETE CASCADE,
  step TEXT NOT NULL,
  reason TEXT NOT NULL,
  approver TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_waivers_phase_id ON waivers(phase_id);

-- Key-Value Table for free STATE.md fields and retry counters
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);