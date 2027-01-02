import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SqlVaultIndexStore } from "@collector/core";
import {
  FakeEmbeddingEngine,
  getItemEmbedding,
} from "@collector/core/node";
import { runMigrations } from "@collector/db";
import { BetterSqliteMigrator } from "../../../db/src/testing/better-sqlite.js";
import { createInstalledEmbeddingModelManager } from "./embedding-model-manager.js";
import { createItemEmbeddingsService } from "./item-embeddings-service.js";

describe("createItemEmbeddingsService", () => {
  let dataDir = "";
  let db: BetterSqliteMigrator | null = null;

  afterEach(async () => {
    db?.close();
    db = null;
    if (dataDir) {
      await rm(dataDir, { recursive: true, force: true });
      dataDir = "";
    }
  });

  it("refreshes vectors and returns similar ids via FakeEmbeddingEngine", async () => {
    dataDir = await mkdtemp(join(tmpdir(), "collector-emb-svc-"));
    db = BetterSqliteMigrator.open(join(dataDir, "index.db"));
    await runMigrations(db);
    await db.execute(
      `INSERT INTO vaults (id, path, name, description, is_default, created_at, updated_at)
       VALUES (?, ?, ?, '', 1, ?, ?)`,
      ["v1", dataDir, "V", "t", "t"],
    );
    for (const [id, title] of [
      ["a.md", "Garden roses"],
      ["b.md", "Garden tulips"],
      ["c.md", "Quantum foam"],
    ] as const) {
      await db.execute(
        `INSERT INTO items (
          id, vault_id, title, description, content_type, source_type,
          metadata_json, properties_json, has_content_file, folder_path,
          created_at, updated_at, content_revision, word_count, character_count
        ) VALUES (?, 'v1', ?, 'plants and soil', 'note', 'manual', '{}', '{}', 0, '', 't', 't', 1, 0, 0)`,
        [id, title],
      );
    }

    const service = createItemEmbeddingsService({
      getDb: () => db!,
      cacheDir: join(dataDir, "transformers-cache"),
      engine: new FakeEmbeddingEngine(),
    });

    await service.refresh([
      {
        itemId: "a.md",
        title: "Garden roses",
        description: "plants and soil",
        tagNames: ["garden"],
        contentRevision: 1,
      },
      {
        itemId: "b.md",
        title: "Garden tulips",
        description: "plants and soil",
        tagNames: ["garden"],
        contentRevision: 1,
      },
      {
        itemId: "c.md",
        title: "Quantum foam",
        description: "particle physics",
        tagNames: ["science"],
        contentRevision: 1,
      },
    ]);

    const result = await service.findSimilarItems("a.md", 2);
    if (result.status !== "ready") {
      throw new Error("expected ready result");
    }
    const { hits } = result;
    expect(hits[0]?.id).toBe("b.md");
    expect(hits.length).toBe(2);

    // Index store still works alongside embeddings table.
    const index = new SqlVaultIndexStore(db);
    expect(await index.listVaultItemIds("v1")).toHaveLength(3);
  });

  it("findSimilarItems encodes open item sync and folder neighbors in background", async () => {
    dataDir = await mkdtemp(join(tmpdir(), "collector-emb-ondemand-"));
    db = BetterSqliteMigrator.open(join(dataDir, "index.db"));
    await runMigrations(db);
    await db.execute(
      `INSERT INTO vaults (id, path, name, description, is_default, created_at, updated_at)
       VALUES (?, ?, ?, '', 1, ?, ?)`,
      ["v1", dataDir, "V", "t", "t"],
    );
    for (const [id, title] of [
      ["a.md", "Garden roses"],
      ["b.md", "Garden tulips"],
    ] as const) {
      await db.execute(
        `INSERT INTO items (
          id, vault_id, title, description, content_type, source_type,
          metadata_json, properties_json, has_content_file, folder_path,
          created_at, updated_at, content_revision, word_count, character_count
        ) VALUES (?, 'v1', ?, 'plants', 'note', 'manual', '{}', '{}', 0, 'garden', 't', 't', 1, 0, 0)`,
        [id, title],
      );
    }

    const service = createItemEmbeddingsService({
      getDb: () => db!,
      cacheDir: join(dataDir, "transformers-cache"),
      engine: new FakeEmbeddingEngine(),
      resolveActiveVaultId: () => "v1",
    });

    await service.findSimilarItems("a.md", 1);
    expect(await getItemEmbedding(db!, "a.md")).not.toBeNull();

    await vi.waitFor(async () => {
      expect(await getItemEmbedding(db!, "b.md")).not.toBeNull();
    });
    const hits = await service.findSimilarItems("a.md", 1);
    expect(hits).toEqual({
      status: "ready",
      hits: [{ id: "b.md", score: expect.any(Number) }],
    });
  });

  it("never encodes while the model is not ready", async () => {
    dataDir = await mkdtemp(join(tmpdir(), "collector-emb-gated-"));
    db = BetterSqliteMigrator.open(join(dataDir, "index.db"));
    await runMigrations(db);
    await db.execute(
      `INSERT INTO vaults (id, path, name, description, is_default, created_at, updated_at)
       VALUES (?, ?, ?, '', 1, ?, ?)`,
      ["v1", dataDir, "V", "t", "t"],
    );
    for (const id of ["a.md", "b.md", "c.md"]) {
      await db.execute(
        `INSERT INTO items (
          id, vault_id, title, description, content_type, source_type,
          metadata_json, properties_json, has_content_file, folder_path,
          created_at, updated_at, content_revision, word_count, character_count
        ) VALUES (?, 'v1', 'Garden roses', 'plants', 'note', 'manual', '{}', '{}', 0, '', 't', 't', 1, 0, 0)`,
        [id],
      );
    }
    const input = (itemId: string) => ({
      itemId,
      title: "Garden roses",
      description: "plants",
      tagNames: [],
      contentRevision: 1,
    });
    await createItemEmbeddingsService({
      getDb: () => db!,
      cacheDir: dataDir,
      engine: new FakeEmbeddingEngine(),
    }).refresh([input("a.md"), input("b.md")]);

    const engine = new FakeEmbeddingEngine();
    const encode = vi.spyOn(engine, "encode");
    const service = createItemEmbeddingsService({
      getDb: () => db!,
      cacheDir: dataDir,
      engine,
      model: {
        ...createInstalledEmbeddingModelManager(),
        getState: () => ({ status: "downloading" }),
        isReady: () => false,
      },
      resolveActiveVaultId: () => "v1",
    });

    expect(await service.findSimilarItems("c.md", 2)).toEqual({
      status: "unavailable",
      reason: "model-not-ready",
    });
    expect(await service.findSimilarItems("a.md", 2)).toEqual({
      status: "ready",
      hits: [{ id: "b.md", score: expect.any(Number) }],
    });
    await expect(service.findSimilarItems("c.md", 0)).rejects.toThrow(
      /limit must be positive/,
    );
    await expect(service.refresh([input("c.md")])).rejects.toThrow(
      /before the model is ready/,
    );
    await service.deferRefresh([input("a.md")]);
    expect((await getItemEmbedding(db!, "a.md"))?.contentRevision).toBe(1);
    await service.deferRefresh([{ ...input("a.md"), title: "Other" }]);
    expect((await getItemEmbedding(db!, "a.md"))?.contentRevision).toBe(-1);
    await service.deferRefresh([
      { ...input("b.md"), title: "", description: "" },
    ]);
    expect(await getItemEmbedding(db!, "b.md")).toBeNull();
    expect(encode).not.toHaveBeenCalled();
  });
});
