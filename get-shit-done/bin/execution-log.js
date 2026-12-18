const { newId } = require('./state-store.js');

const EVENT_TYPES = {
  ROADMAP_START: 'roadmap_start',
  ROADMAP_COMPLETE: 'roadmap_complete',
  PHASE_START: 'phase_start',
  PHASE_COMPLETE: 'phase_complete',
  PHASE_FAILED: 'phase_failed',
  CHECKPOINT: 'checkpoint',
  DEPENDENCY_WAIT: 'dependency_wait',
  RESUME: 'resume',
  USER_DECISION: 'user_decision',
  KNOWLEDGE_QUERY: 'knowledge_query',
  KNOWLEDGE_WRITE: 'knowledge_write',
  MODEL_SELECTED: 'model_selected',
  TASK_OUTCOME: 'task_outcome',
  TIER_ESCALATION: 'tier_escalation'
};

// Events are run_events rows: event_type = type, data = the full event JSON (S-2). Callers inside a store
// transaction use insertEvent(db, ...): a second connection would wait on the open IMMEDIATE transaction.
function insertEvent(db, event) {
  if (!event.type) {
    throw new Error('Event must have a type field');
  }
  const timestamp = new Date().toISOString();
  db.prepare('INSERT INTO run_events (id, event_type, data) VALUES (?, ?, ?)')
    .run(newId(), event.type, JSON.stringify({ timestamp, ...event }));
  return { success: true, event_id: timestamp };
}

function readEvents(db) {
  return db.prepare('SELECT event_type, data FROM run_events ORDER BY id').all()
    .map((r) => ({ type: r.event_type, ...JSON.parse(r.data) }));
}

function withDb(projectPath, fn) {
  const store = require('./state-store.js');
  const db = store.openStore(projectPath);
  try {
    return fn(db, store);
  } finally {
    db.close();
  }
}

function appendEvent(projectPath, event) {
  return withDb(projectPath, (db, store) => store.tx(db, () => insertEvent(db, event)));
}

function getHistory(projectPath) {
  return withDb(projectPath, readEvents);
}

/**
 * Get currently executing phase
 */
function getCurrentPhase(projectPath) {
  const events = getHistory(projectPath);

  // Find most recent phase_start without matching phase_complete
  const phaseStarts = events.filter(e => e.type === EVENT_TYPES.PHASE_START);
  const phaseCompletes = events.filter(e =>
    e.type === EVENT_TYPES.PHASE_COMPLETE || e.type === EVENT_TYPES.PHASE_FAILED
  );

  // Check each phase_start from most recent to oldest
  for (let i = phaseStarts.length - 1; i >= 0; i--) {
    const start = phaseStarts[i];
    const hasComplete = phaseCompletes.some(c => c.phase === start.phase);

    if (!hasComplete) {
      return { phase: start.phase, started_at: start.timestamp };
    }
  }

  return null;
}

/**
 * Get most recent checkpoint
 */
function getLastCheckpoint(projectPath, phase) {
  const events = getHistory(projectPath);

  let checkpoints = events.filter(e => e.type === EVENT_TYPES.CHECKPOINT);

  // Filter by phase if specified
  if (phase !== undefined) {
    checkpoints = checkpoints.filter(e => e.phase === phase);
  }

  // Return most recent
  return checkpoints.length > 0 ? checkpoints[checkpoints.length - 1] : null;
}

/**
 * Get aggregate execution statistics
 */
function getExecutionStats(projectPath) {
  const events = getHistory(projectPath);

  const phasesStarted = events.filter(e => e.type === EVENT_TYPES.PHASE_START).length;
  const phasesCompleted = events.filter(e => e.type === EVENT_TYPES.PHASE_COMPLETE).length;
  const phasesFailed = events.filter(e => e.type === EVENT_TYPES.PHASE_FAILED).length;
  const checkpointCount = events.filter(e => e.type === EVENT_TYPES.CHECKPOINT).length;

  // Calculate total duration
  let totalDurationMs = 0;
  const roadmapStarts = events.filter(e => e.type === EVENT_TYPES.ROADMAP_START);
  const roadmapCompletes = events.filter(e => e.type === EVENT_TYPES.ROADMAP_COMPLETE);

  if (roadmapStarts.length > 0 && roadmapCompletes.length > 0) {
    const firstStart = new Date(roadmapStarts[0].timestamp);
    const lastComplete = new Date(roadmapCompletes[roadmapCompletes.length - 1].timestamp);
    totalDurationMs = lastComplete - firstStart;
  }

  return {
    phases_completed: phasesCompleted,
    phases_failed: phasesFailed,
    total_duration_ms: totalDurationMs,
    checkpoint_count: checkpointCount
  };
}

/**
 * Detect if execution was interrupted
 */
function needsResume(projectPath) {
  const currentPhase = getCurrentPhase(projectPath);

  if (currentPhase) {
    const lastCheckpoint = getLastCheckpoint(projectPath, currentPhase.phase);
    return {
      needs_resume: true,
      interrupted_phase: currentPhase.phase,
      last_checkpoint: lastCheckpoint
    };
  }

  return { needs_resume: false };
}

/**
 * Build context for resumption
 */
function getResumeContext(projectPath) {
  const resumeInfo = needsResume(projectPath);

  if (!resumeInfo.needs_resume) {
    return null;
  }

  const phase = resumeInfo.interrupted_phase;
  const checkpoint = resumeInfo.last_checkpoint;

  // Get all events for this phase
  const timeline = getPhaseTimeline(projectPath, phase);

  // Determine next steps based on checkpoint
  let nextSteps = 'Resume execution from interrupted phase';
  if (checkpoint) {
    nextSteps = `Resume from checkpoint: ${checkpoint.checkpoint_id || 'unknown'}`;
  }

  return {
    phase,
    checkpoint,
    timeline,
    next_steps: nextSteps
  };
}

/**
 * Log resume event
 */
function markResumed(projectPath, phase) {
  const lastCheckpoint = getLastCheckpoint(projectPath, phase);

  appendEvent(projectPath, {
    type: EVENT_TYPES.RESUME,
    phase,
    previous_checkpoint: lastCheckpoint ? lastCheckpoint.checkpoint_id : null
  });

  return { success: true };
}

/**
 * Get all events for a specific phase
 */
function getPhaseTimeline(projectPath, phase) {
  const events = getHistory(projectPath);
  return events.filter(e => e.phase === phase);
}

module.exports = {
  EVENT_TYPES,
  insertEvent,
  readEvents,
  appendEvent,
  getHistory,
  getCurrentPhase,
  getLastCheckpoint,
  getExecutionStats,
  needsResume,
  getResumeContext,
  markResumed,
  getPhaseTimeline
};
