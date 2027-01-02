import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DerivedCatchUpStatus, JobPermanentFailure } from "@collector/api";
import { FakeEmbeddingEngine } from "@collector/core/node";
import {
  refreshEmbeddingsJobType,
  selfContainedCollectorProfileLayout,
} from "@collector/shared";
import { BetterSqliteMigrator } from "../../../db/src/testing/better-sqlite.js";
import {
  createServiceDomainRuntime,
  type ServiceDomainRuntime,
} from "../host/domain-runtime.js";
import { enqueueRefreshEmbeddings } from "../jobs/handlers/refresh-embeddings.js";
import { createJobQueue } from "../jobs/job-queue.js";
import { createJobRegistry } from "../jobs/job-registry.js";
import {
  createEmbeddingModelManager,
  type EmbeddingModelManager,
} from "./embedding-model-manager.js";

const BODY = Buffer.from("model-bytes");
const WAIT = { timeout: 15_000, interval: 50 };

describe("domain runtime with background model install", () => {
  let dataDir: string;
  let server: Server;
  let held: ServerResponse[];
  let mode: "hold" | "missing";
  let runtime: ServiceDomainRuntime | null;
  let model: EmbeddingModelManager;
  let statuses: DerivedCatchUpStatus[];
  let failures: JobPermanentFailure[];

  const layout = () => selfContainedCollectorProfileLayout(dataDir);

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "collector-model-runtime-"));
    held = [];
    mode = "hold";
    runtime = null;
    statuses = [];
    failures = [];
    server = createServer((_req, res) => {
      if (mode === "missing") {
        res.writeHead(404).end();
        return;
      }
      held.push(res);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    await runtime?.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await rm(dataDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  async function boot(): Promise<ServiceDomainRuntime> {
    model = createEmbeddingModelManager({
      cacheDir: join(dataDir, "transformers-cache"),
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      retryDelaysMs: [],
      manifest: {
        modelId: "org/model",
        revision: "rev1",
        files: [
          {
            path: "model.onnx",
            size: BODY.length,
            sha256: createHash("sha256").update(BODY).digest("hex"),
          },
        ],
      },
    });
    const rt = createServiceDomainRuntime(layout(), {
      embeddings: { engine: new FakeEmbeddingEngine(), model },
    });
    runtime = rt;
    rt.derivedCatchUpStatus.subscribe((s) => statuses.push(s));
    rt.jobPermanentFailure.subscribe((f) => failures.push(f));
    await rt.open();
    await rt.ensureInitialized();
    await rt.vaults.ensureActiveVault();
    await rt.syncPluginWake.notifyVaultReady();
    return rt;
  }

  async function query<T>(sql: string): Promise<T[]> {
    const db = BetterSqliteMigrator.open(layout().indexDbPath);
    try {
      return await db.select<T>(sql, []);
    } finally {
      db.close();
    }
  }

  async function waitIndexed(rt: ServiceDomainRuntime, count: number) {
    await vi.waitFor(async () => {
      const stats = await rt.jobs.stats();
      expect(stats.pending + stats.running).toBe(0);
      expect(await query("SELECT id FROM items")).toHaveLength(count);
    }, WAIT);
  }

  it("defers indexing while downloading and catches up once ready", async () => {
    const rt = await boot();
    await vi.waitFor(() => expect(held).toHaveLength(1), WAIT);
    expect(model.getState()).toEqual({ status: "downloading" });

    await rt.tagsFolders.createFolder("Gardening");
    const a = await rt.itemsSearch.createItem({
      title: "Gardening roses",
      content_type: "note",
      content: "roses",
    });
    const b = await rt.itemsSearch.createItem({
      title: "Gardening tulips",
      content_type: "note",
      content: "tulips",
    });
    await waitIndexed(rt, 3);

    expect((await rt.jobs.stats()).byType.refreshEmbeddings).toBeUndefined();
    expect(statuses.every((s) => s.embeddings.status === "idle")).toBe(true);
    expect(await rt.itemsSearch.findSimilarItems(a.id, 5)).toEqual({
      status: "unavailable",
      reason: "model-not-ready",
    });
    const folders = await rt.itemsSearch.suggestItemFolderMoves(a.id, 3);
    expect(folders.map((f) => f.path)).toContain("Gardening");

    held[0]!.writeHead(200).end(BODY);
    await vi.waitFor(async () => {
      expect(await query("SELECT item_id FROM item_embeddings")).toHaveLength(3);
    }, WAIT);
    const result = await rt.itemsSearch.findSimilarItems(a.id, 5);
    expect(result.status).toBe("ready");
    expect(
      result.status === "ready" && result.hits.map((h) => h.id),
    ).toContain(b.id);
    expect(failures).toEqual([]);
  }, 40_000);

  it("re-indexes edits made while the model was unavailable", async () => {
    const first = await boot();
    const item = await first.itemsSearch.createItem({
      title: "Gardening roses",
      content_type: "note",
      content: "roses",
    });
    await vi.waitFor(() => expect(held).toHaveLength(1), WAIT);
    held[0]!.writeHead(200).end(BODY);
    const read = () =>
      query<{ input_fingerprint: string; content_revision: number }>(
        `SELECT input_fingerprint, content_revision FROM item_embeddings WHERE item_id = '${item.id}'`,
      );
    await vi.waitFor(async () => expect(await read()).toHaveLength(1), WAIT);
    await waitIndexed(first, 2);
    const [before] = await read();
    await first.close();
    runtime = null;
    held = [];
    await rm(join(dataDir, "transformers-cache"), { recursive: true });

    const second = await boot();
    await second.itemsSearch.updateItem(item.id, {
      title: "Quantum chromodynamics",
    });
    await vi.waitFor(async () => {
      expect((await read())[0]?.content_revision).toBe(-1);
    }, WAIT);
    await vi.waitFor(() => expect(held).toHaveLength(1), WAIT);
    held[0]!.writeHead(200).end(BODY);
    await vi.waitFor(async () => {
      const [after] = await read();
      expect(after?.content_revision).toBe(before!.content_revision);
      expect(after?.input_fingerprint).not.toBe(before!.input_fingerprint);
    }, WAIT);
  }, 40_000);

  it("keeps a failed install out of job failures", async () => {
    mode = "missing";
    const rt = await boot();
    await vi.waitFor(() => expect(model.getState().status).toBe("failed"), WAIT);
    await waitIndexed(rt, 1);
    expect((await rt.jobs.stats()).byType.refreshEmbeddings).toBeUndefined();
    expect(failures).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(
      "[embeddings] model install failed",
      expect.objectContaining({ file: "model.onnx" }),
    );
  }, 30_000);

  it("cancels leftover refreshEmbeddings jobs on startup", async () => {
    const registry = createJobRegistry([refreshEmbeddingsJobType]);
    registry.register(refreshEmbeddingsJobType, async () => ({ status: "ok" }));
    const queue = await createJobQueue({
      dbPath: layout().jobsDbPath,
      registry,
    });
    const payload = (itemId: string) => ({
      vaultId: "v1",
      inputs: [
        { itemId, title: "T", description: "", tagNames: [], contentRevision: 1 },
      ],
    });
    const pending = await enqueueRefreshEmbeddings(queue, payload("a.md"));
    const running = await enqueueRefreshEmbeddings(queue, payload("b.md"));
    await queue.stop();
    const db = BetterSqliteMigrator.open(layout().jobsDbPath);
    await db.execute("UPDATE jobs SET status = 'running' WHERE id = ?", [
      running.id,
    ]);
    db.close();

    const rt = await boot();
    expect((await rt.jobs.getJob(pending.id))?.status).toBe("cancelled");
    expect((await rt.jobs.getJob(running.id))?.status).toBe("cancelled");
  }, 30_000);
});
