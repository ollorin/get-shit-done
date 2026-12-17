-- lib/store/schema.sql
-- SQLite schema for project state management
-- All entity IDs are store-allocated using AUTOINCREMENT
-- WAL mode with BEGIN IMMEDIATE transactions
-- Status values enforced by CHECK constraints + application validation

-- ─── Schema Version Table ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

-- ─── Milestones Table ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'completed', 'archived')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_milestones_status ON milestones(status);

-- ─── Phases Table ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS phases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  milestone_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  name TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'blocked', 'failed', 'gaps_found', 'human_needed')),
  risk_domains TEXT NOT NULL DEFAULT '[]',
  rigour TEXT NOT NULL DEFAULT 'standard',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (milestone_id) REFERENCES milestones(id) ON DELETE CASCADE,
  UNIQUE (milestone_id, number)
);

CREATE INDEX IF NOT EXISTS idx_phases_milestone_id ON phases(milestone_id);
CREATE INDEX IF NOT EXISTS idx_phases_status ON phases(status);

-- ─── Plans Table ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phase_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  name TEXT NOT NULL,
  objective TEXT NOT NULL,
  wave INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'blocked', 'failed')),
  depends_on TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (phase_id) REFERENCES phases(id) ON DELETE CASCADE,
  UNIQUE (phase_id, number)
);

CREATE INDEX IF NOT EXISTS idx_plans_phase_id ON plans(phase_id);
CREATE INDEX IF NOT EXISTS idx_plans_status ON plans(status);
CREATE INDEX IF NOT EXISTS idx_plans_wave ON plans(wave);

-- ─── Decisions Table ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  source TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  reversibility TEXT NOT NULL,
  phase_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (phase_id) REFERENCES phases(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_decisions_phase_id ON decisions(phase_id);
CREATE INDEX IF NOT EXISTS idx_decisions_kind ON decisions(kind);

-- ─── Run Events Table ─────────────────────────────────────────────────────────
-- Designed for same-transaction insert with state change (atomic audit trail)
CREATE TABLE IF NOT EXISTS run_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  phase_id INTEGER,
  plan_id INTEGER,
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (phase_id) REFERENCES phases(id) ON DELETE SET NULL,
  FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_run_events_phase_id ON run_events(phase_id);
CREATE INDEX IF NOT EXISTS idx_run_events_plan_id ON run_events(plan_id);
CREATE INDEX IF NOT EXISTS idx_run_events_created_at ON run_events(created_at);
CREATE INDEX IF NOT EXISTS idx_run_events_event_type ON run_events(event_type);

-- ─── Leases Table ─────────────────────────────────────────────────────────────
-- UNIQUE constraint on (phase_id, plan_id, role) for lease uniqueness
CREATE TABLE IF NOT EXISTS leases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  role TEXT NOT NULL,
  phase_id INTEGER NOT NULL,
  plan_id INTEGER,
  acquired_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (phase_id) REFERENCES phases(id) ON DELETE CASCADE,
  FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE CASCADE,
  UNIQUE (phase_id, plan_id, role)
);

CREATE INDEX IF NOT EXISTS idx_leases_phase_id ON leases(phase_id);
CREATE INDEX IF NOT EXISTS idx_leases_plan_id ON leases(plan_id);
CREATE INDEX IF NOT EXISTS idx_leases_agent_id ON leases(agent_id);
CREATE INDEX IF NOT EXISTS idx_leases_expires_at ON leases(expires_at);

-- ─── Worktrees Table ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS worktrees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  branch TEXT NOT NULL,
  phase_id INTEGER NOT NULL,
  plan_id INTEGER,
  owner TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (phase_id) REFERENCES phases(id) ON DELETE CASCADE,
  FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_worktrees_phase_id ON worktrees(phase_id);
CREATE INDEX IF NOT EXISTS idx_worktrees_plan_id ON worktrees(plan_id);
CREATE INDEX IF NOT EXISTS idx_worktrees_owner ON worktrees(owner);

-- ─── Checkpoints Table ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS checkpoints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phase_id INTEGER NOT NULL,
  plan_id INTEGER NOT NULL,
  step TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (phase_id) REFERENCES phases(id) ON DELETE CASCADE,
  FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE CASCADE,
  UNIQUE (phase_id, plan_id, step)
);

CREATE INDEX IF NOT EXISTS idx_checkpoints_phase_id ON checkpoints(phase_id);
CREATE INDEX IF NOT EXISTS idx_checkpoints_plan_id ON checkpoints(plan_id);
CREATE INDEX IF NOT EXISTS idx_checkpoints_status ON checkpoints(status);

-- ─── Waivers Table ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS waivers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phase_id INTEGER NOT NULL,
  step TEXT NOT NULL,
  reason TEXT NOT NULL,
  approver TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (phase_id) REFERENCES phases(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_waivers_phase_id ON waivers(phase_id);

-- ─── Initial Schema Version ──────────────────────────────────────────────────
INSERT OR IGNORE INTO schema_version (version, applied_at) VALUES (1, strftime('%s', 'now') * 1000);