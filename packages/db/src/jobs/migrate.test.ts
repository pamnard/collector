import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BetterSqliteMigrator } from "../testing/better-sqlite.js";
import {
  CURRENT_JOBS_SCHEMA_VERSION,
  runJobsMigrations,
} from "./migrate.js";

describe("runJobsMigrations (#628)", () => {
  let tempDir = "";

  afterEach(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
  });

  it("applies jobs schema on a fresh database", async () => {
    tempDir = mkdtempSync(join(tmpdir(), "collector-jobs-db-"));
    const db = BetterSqliteMigrator.open(join(tempDir, "jobs.db"));

    const applied = await runJobsMigrations(db);
    expect(applied).toEqual([1, 2]);
    expect(CURRENT_JOBS_SCHEMA_VERSION).toBe(2);

    const columns = await db.select<{ name: string }>("PRAGMA table_info(jobs)");
    for (const column of [
      "id",
      "type",
      "payload_json",
      "status",
      "priority",
      "idempotency_key",
      "attempts",
      "max_attempts",
      "available_at",
      "created_at",
      "updated_at",
    ]) {
      expect(columns.some((entry) => entry.name === column)).toBe(true);
    }

    const indexes = await db.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name IS NOT NULL",
    );
    const indexNames = new Set(indexes.map((row) => row.name));
    expect(indexNames.has("jobs_status_type")).toBe(true);
    expect(indexNames.has("jobs_idempotency_lookup")).toBe(true);
    expect(indexNames.has("jobs_terminal_finished")).toBe(true);

    db.close();
  });

  it("upgrades v1 jobs DB with covering indexes", async () => {
    tempDir = mkdtempSync(join(tmpdir(), "collector-jobs-db-"));
    const db = BetterSqliteMigrator.open(join(tempDir, "jobs.db"));

    // Apply only v1 statements (simulate existing install).
    const { JOBS_MIGRATION_001 } = await import("./001_initial.js");
    const { splitSqlMigration } = await import("../migrate.js");
    for (const statement of splitSqlMigration(JOBS_MIGRATION_001)) {
      await db.execute(statement);
    }
    await db.execute(
      "INSERT INTO schema_migrations(version, applied_at) VALUES (1, datetime('now'))",
    );

    expect(await runJobsMigrations(db)).toEqual([2]);
    expect(await runJobsMigrations(db)).toEqual([]);

    const indexes = await db.select<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'jobs_status_type'",
    );
    expect(indexes).toHaveLength(1);

    db.close();
  });

  it("is a no-op on second run", async () => {
    tempDir = mkdtempSync(join(tmpdir(), "collector-jobs-db-"));
    const db = BetterSqliteMigrator.open(join(tempDir, "jobs.db"));

    await runJobsMigrations(db);
    expect(await runJobsMigrations(db)).toEqual([]);

    db.close();
  });
});
