CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL REFERENCES agents(id),
  wallet_id TEXT NOT NULL REFERENCES wallets(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'queued', 'planning', 'running', 'waiting_for_payment', 'waiting_for_approval',
    'resuming', 'completed', 'failed', 'cancelled'
  )),
  max_budget TEXT NOT NULL,
  budget_spent TEXT NOT NULL DEFAULT '0',
  deadline INTEGER,
  allowed_tools_json TEXT NOT NULL,
  approval_required INTEGER NOT NULL CHECK (approval_required IN (0, 1)),
  cancellation_requested_at INTEGER,
  result_json TEXT,
  error_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_agent_status_time ON tasks(agent_id, status, created_at);
CREATE INDEX IF NOT EXISTS tasks_wallet_time ON tasks(wallet_id, created_at);

CREATE TABLE IF NOT EXISTS task_events (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  sequence_number INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT,
  message TEXT NOT NULL,
  tool_name TEXT,
  userop_hash TEXT,
  transaction_hash TEXT,
  metadata_json TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (task_id, sequence_number)
);
CREATE INDEX IF NOT EXISTS task_events_task_sequence ON task_events(task_id, sequence_number);

CREATE TABLE IF NOT EXISTS task_payments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  intent_id TEXT NOT NULL,
  amount TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('prepared', 'submitted', 'included', 'confirmed', 'failed')),
  userop_hash TEXT,
  transaction_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (agent_id, intent_id)
);
CREATE INDEX IF NOT EXISTS task_payments_task_status ON task_payments(task_id, status);
CREATE INDEX IF NOT EXISTS task_payments_userop ON task_payments(userop_hash);

CREATE TRIGGER IF NOT EXISTS task_events_append_only_update
BEFORE UPDATE ON task_events BEGIN SELECT RAISE(ABORT, 'task events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS task_events_append_only_delete
BEFORE DELETE ON task_events BEGIN SELECT RAISE(ABORT, 'task events are append-only'); END;
