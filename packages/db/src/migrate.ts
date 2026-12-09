import { MIGRATION_001 } from "./migrations/001_initial.js";

export interface Migration {
  version: number;
  sql: string;
}

export const MIGRATIONS: Migration[] = [{ version: 1, sql: MIGRATION_001 }];

export const CURRENT_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

export function splitSqlMigration(sql: string): string[] {
  const withoutLineComments = sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");

  return withoutLineComments
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
}

export interface SqlExecutor {
  execute(query: string, bindValues?: unknown[]): Promise<number>;
}

export interface SqlReader {
  select<T>(query: string, bindValues?: unknown[]): Promise<T[]>;
}

export type SqlMigrator = SqlExecutor & SqlReader;

async function readAppliedVersions(db: SqlReader): Promise<Set<number>> {
  try {
    const rows = await db.select<{ version: number }>(
      "SELECT version FROM schema_migrations ORDER BY version",
    );
    return new Set(rows.map((row) => row.version));
  } catch {
    return new Set();
  }
}

async function recordMigration(db: SqlExecutor, version: number): Promise<void> {
  await db.execute(
    "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, datetime('now'))",
    [version],
  );
}

async function tableExists(db: SqlReader, name: string): Promise<boolean> {
  const rows = await db.select<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [name],
  );
  return rows.length > 0;
}

/**
 * Indexes added to 001_initial after v1 already shipped. Apply without a
 * schema version bump. Do **not** fail open when a base table is missing —
 * incomplete legacy DBs must still open so ensureHealthy can rebuild (#162).
 */
export async function ensureIndexSchemaIndexes(db: SqlMigrator): Promise<void> {
  if (await tableExists(db, "items")) {
    await db.execute(
      "CREATE INDEX IF NOT EXISTS idx_items_vault_id ON items(vault_id, id)",
    );
  }
  if (await tableExists(db, "item_tags")) {
    await db.execute(
      "CREATE INDEX IF NOT EXISTS idx_item_tags_tag_id ON item_tags(tag_id)",
    );
  }
  if (await tableExists(db, "item_edges")) {
    await db.execute(
      `CREATE INDEX IF NOT EXISTS idx_item_edges_text_raw_target
       ON item_edges(vault_id, raw_target, resolve_status)
       WHERE source = 'text'
         AND resolve_status IN ('unresolved', 'ambiguous')`,
    );
  }
}

export async function runMigrations(db: SqlMigrator): Promise<number[]> {
  const applied = await readAppliedVersions(db);
  const newlyApplied: number[] = [];

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) {
      continue;
    }

    for (const statement of splitSqlMigration(migration.sql)) {
      await db.execute(statement);
    }

    await recordMigration(db, migration.version);
    newlyApplied.push(migration.version);
  }

  // Existing version=1 DBs skipped the CREATE INDEX statements above — apply
  // any indexes added later to 001_initial without a schema version bump.
  await ensureIndexSchemaIndexes(db);

  return newlyApplied;
}

export function getInitialMigration(): string {
  return MIGRATION_001;
}
