export const JOBS_MIGRATION_002 = `-- Jobs schema v2: covering indexes for stats/idempotency/prune
CREATE INDEX IF NOT EXISTS jobs_status_type
  ON jobs(status, type);

CREATE INDEX IF NOT EXISTS jobs_idempotency_lookup
  ON jobs(idempotency_key, created_at DESC)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS jobs_terminal_finished
  ON jobs(finished_at)
  WHERE status IN ('succeeded', 'failed', 'cancelled');
`;
