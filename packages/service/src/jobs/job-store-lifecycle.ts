import type { SqlMigrator } from "@collector/db";
import { VAULT_MUTATING_BULK_JOB_TYPE_IDS } from "@collector/shared";
import type { JobRow } from "./job-store-types.js";
import type { JobStoreQuery } from "./job-store-query.js";

export function createJobStoreLifecycle(
  db: SqlMigrator,
  getJob: JobStoreQuery["getJob"],
) {
  async function reclaimRunning(nowIso: string): Promise<number> {
    return db.execute(
      `UPDATE jobs
       SET status = 'pending', started_at = NULL, updated_at = ?
       WHERE status = 'running'`,
      [nowIso],
    );
  }

  async function listActiveByType(type: string): Promise<JobRow[]> {
    return db.select<JobRow>(
      `SELECT * FROM jobs WHERE type = ? AND status IN ('pending', 'running')`,
      [type],
    );
  }

  /** Cancel persisted pending/running jobs of one type; only before the runner starts. */
  async function cancelActiveByType(type: string, nowIso: string): Promise<number> {
    return db.execute(
      `UPDATE jobs
       SET status = 'cancelled', updated_at = ?, finished_at = ?
       WHERE type = ? AND status IN ('pending', 'running')`,
      [nowIso, nowIso, type],
    );
  }

  /** Return a single claimed (running) job to pending — e.g. stop after claim, before execute. */
  async function releaseClaim(id: string, nowIso: string): Promise<void> {
    const changes = await db.execute(
      `UPDATE jobs
       SET status = 'pending', started_at = NULL, updated_at = ?
       WHERE id = ? AND status = 'running'`,
      [nowIso, id],
    );
    if (changes === 0) {
      throw new Error(`releaseClaim: job not running: ${id}`);
    }
  }

  async function claimNext(
    nowIso: string,
    options?: { skipVaultMutatingBulkJobs?: boolean },
  ): Promise<JobRow | null> {
    const skipVaultMutatingBulkJobs =
      options?.skipVaultMutatingBulkJobs === true;
    const excludeTypes = skipVaultMutatingBulkJobs
      ? VAULT_MUTATING_BULK_JOB_TYPE_IDS
      : [];
    const params: unknown[] = [nowIso];
    let typeFilter = "";
    if (excludeTypes.length > 0) {
      // Exclude by type only — priority must not open a second bulk-mutator slot.
      typeFilter = ` AND type NOT IN (${excludeTypes.map(() => "?").join(", ")})`;
      params.push(...excludeTypes);
    }
    const candidates = await db.select<JobRow>(
      `SELECT * FROM jobs
       WHERE status = 'pending' AND available_at <= ?${typeFilter}
       ORDER BY priority DESC, created_at ASC
       LIMIT 1`,
      params,
    );
    const candidate = candidates[0];
    if (!candidate) {
      return null;
    }
    const changes = await db.execute(
      `UPDATE jobs
       SET status = 'running', started_at = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`,
      [nowIso, nowIso, candidate.id],
    );
    if (changes === 0) {
      return null;
    }
    return {
      ...candidate,
      status: "running",
      started_at: nowIso,
      updated_at: nowIso,
    };
  }

  async function markSucceeded(id: string, nowIso: string): Promise<void> {
    await db.execute(
      `UPDATE jobs
       SET status = 'succeeded', finished_at = ?, updated_at = ?, last_error = NULL
       WHERE id = ?`,
      [nowIso, nowIso, id],
    );
  }

  async function markFailed(
    id: string,
    nowIso: string,
    error: string,
  ): Promise<void> {
    await db.execute(
      `UPDATE jobs
       SET status = 'failed', finished_at = ?, updated_at = ?, last_error = ?
       WHERE id = ?`,
      [nowIso, nowIso, error, id],
    );
  }

  async function scheduleRetry(input: {
    id: string;
    nowIso: string;
    availableAt: string;
    error: string;
    burnAttempt: boolean;
  }): Promise<{ status: "pending" | "failed"; attempts: number }> {
    const job = await getJob(input.id);
    if (!job) {
      throw new Error(`job not found: ${input.id}`);
    }
    const attempts = input.burnAttempt ? job.attempts + 1 : job.attempts;
    if (input.burnAttempt && attempts >= job.max_attempts) {
      await db.execute(
        `UPDATE jobs
         SET status = 'failed', attempts = ?, finished_at = ?, updated_at = ?, last_error = ?
         WHERE id = ?`,
        [attempts, input.nowIso, input.nowIso, input.error, input.id],
      );
      return { status: "failed", attempts };
    }
    await db.execute(
      `UPDATE jobs
       SET status = 'pending', attempts = ?, available_at = ?, started_at = NULL,
           updated_at = ?, last_error = ?, finished_at = NULL
       WHERE id = ?`,
      [
        attempts,
        input.availableAt,
        input.nowIso,
        input.error,
        input.id,
      ],
    );
    return { status: "pending", attempts };
  }

  /**
   * Delete terminal jobs whose finished_at is strictly before `beforeIso`.
   * Keeps jobs.db from unbounded growth so stats() stays cheap.
   */
  async function pruneTerminalBefore(beforeIso: string): Promise<number> {
    if (!beforeIso.trim()) {
      throw new Error("pruneTerminalBefore requires a non-empty beforeIso");
    }
    return db.execute(
      `DELETE FROM jobs
       WHERE status IN ('succeeded', 'failed', 'cancelled')
         AND finished_at IS NOT NULL
         AND finished_at < ?`,
      [beforeIso],
    );
  }

  return {
    reclaimRunning,
    listActiveByType,
    cancelActiveByType,
    releaseClaim,
    claimNext,
    markSucceeded,
    markFailed,
    scheduleRetry,
    pruneTerminalBefore,
  };
}
