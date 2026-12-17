-- GSD project state, schema v1. Natural TEXT keys: phase '62'/'62.1', plan '62-01', decision 'D-12'.
-- The status lists in CHECK must equal STATUS in index.js (pinned by a test).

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

-- Free STATE.md fields and retry counters.
CREATE TABLE kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
