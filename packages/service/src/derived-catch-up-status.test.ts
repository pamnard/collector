import { describe, expect, it, vi } from "vitest";
import {
  itemDerivedRefreshJobType,
  refreshEmbeddingsJobType,
} from "@collector/shared";
import {
  createDerivedCatchUpStatusRefresher,
  createDerivedCatchUpStatusStore,
  deriveCatchUpStatusFromJobStats,
} from "./derived-catch-up-status.js";

const emptyStats = {
  pending: 0,
  running: 0,
  succeeded: 0,
  failed: 0,
  cancelled: 0,
  byType: {},
};

describe("deriveCatchUpStatusFromJobStats (#767)", () => {
  it("is idle when no derived jobs are active", () => {
    expect(
      deriveCatchUpStatusFromJobStats(emptyStats, "vault-1"),
    ).toEqual({
      vaultId: null,
      status: "idle",
      pending: 0,
      running: 0,
      embeddings: { status: "idle", ready: 0, total: 0, completed: 0 },
    });
  });

  it("is running with counts when derived jobs are queued", () => {
    expect(
      deriveCatchUpStatusFromJobStats(
        {
          ...emptyStats,
          pending: 2,
          byType: {
            [itemDerivedRefreshJobType.id]: {
              pending: 2,
              running: 1,
              succeeded: 0,
              failed: 0,
              cancelled: 0,
            },
          },
        },
        "vault-1",
      ),
    ).toEqual({
      vaultId: "vault-1",
      status: "running",
      pending: 2,
      running: 1,
      embeddings: { status: "idle", ready: 0, total: 0, completed: 0 },
    });
  });

  it("marks embeddings running from refreshEmbeddings jobs or reconcile flag", () => {
    expect(
      deriveCatchUpStatusFromJobStats(
        {
          ...emptyStats,
          byType: {
            [refreshEmbeddingsJobType.id]: {
              pending: 1,
              running: 0,
              succeeded: 0,
              failed: 0,
              cancelled: 0,
            },
          },
        },
        "vault-1",
        { embeddingCoverage: { ready: 10, total: 100 } },
      ),
    ).toMatchObject({
      vaultId: "vault-1",
      embeddings: { status: "running", ready: 10, total: 100 },
    });

    expect(
      deriveCatchUpStatusFromJobStats(emptyStats, "vault-1", {
        embeddingReconcileActive: true,
        embeddingCoverage: { ready: 3, total: 50 },
      }),
    ).toMatchObject({
      vaultId: "vault-1",
      embeddings: { status: "running", ready: 3, total: 50 },
    });
  });
});

describe("createDerivedCatchUpStatusStore", () => {
  it("notifies subscribers on set and skips no-op updates", () => {
    const store = createDerivedCatchUpStatusStore();
    const seen: unknown[] = [];
    const unsub = store.subscribe((status) => {
      seen.push(status);
    });

    store.set({
      vaultId: "v1",
      status: "running",
      pending: 1,
      running: 0,
      embeddings: { status: "idle", ready: 0, total: 0, completed: 0 },
    });
    store.set({
      vaultId: "v1",
      status: "running",
      pending: 1,
      running: 0,
      embeddings: { status: "idle", ready: 0, total: 0, completed: 0 },
    });
    store.set({
      vaultId: null,
      status: "idle",
      pending: 0,
      running: 0,
      embeddings: { status: "idle", ready: 0, total: 0, completed: 0 },
    });

    unsub.unsubscribe();
    expect(seen).toHaveLength(3);
    expect(store.get().status).toBe("idle");
  });
});

describe("createDerivedCatchUpStatusRefresher", () => {
  it("reads job stats and updates the store", async () => {
    const store = createDerivedCatchUpStatusStore();
    const stats = vi.fn(async () => ({
      ...emptyStats,
      pending: 1,
      byType: {
        [itemDerivedRefreshJobType.id]: {
          pending: 1,
          running: 0,
          succeeded: 0,
          failed: 0,
          cancelled: 0,
        },
      },
    }));
    const refresher = createDerivedCatchUpStatusRefresher({
      store,
      stats,
      getActiveVaultId: () => "vault-a",
    });

    await refresher.refresh();

    expect(stats).toHaveBeenCalledOnce();
    expect(store.get()).toEqual({
      vaultId: "vault-a",
      status: "running",
      pending: 1,
      running: 0,
      embeddings: { status: "idle", ready: 0, total: 0, completed: 0 },
    });
  });

  it("publishes completion of an embedding pass never seen as running", async () => {
    const store = createDerivedCatchUpStatusStore();
    const counts = { pending: 0, running: 0, succeeded: 1, failed: 0, cancelled: 0 };
    const refresher = createDerivedCatchUpStatusRefresher({
      store,
      stats: async () => ({
        ...emptyStats,
        byType: { [refreshEmbeddingsJobType.id]: { ...counts } },
      }),
      getActiveVaultId: () => "vault-a",
    });
    await refresher.refresh(true);
    expect(store.get().embeddings).toMatchObject({ status: "idle", completed: 1 });

    counts.running = 1;
    counts.succeeded = 2;
    await refresher.refresh(true);
    expect(store.get().embeddings).toMatchObject({ status: "running", completed: 1 });

    counts.running = 0;
    counts.succeeded = 3;
    await refresher.refresh(true);
    expect(store.get().embeddings).toMatchObject({ status: "idle", completed: 3 });
  });

  it("dispose cancels a pending debounce so flush does not run after teardown (#817)", async () => {
    vi.useFakeTimers();
    try {
      const store = createDerivedCatchUpStatusStore();
      const stats = vi.fn(async () => emptyStats);
      const refresher = createDerivedCatchUpStatusRefresher({
        store,
        stats,
        getActiveVaultId: () => "vault-a",
      });

      void refresher.refresh();
      refresher.dispose();
      await vi.advanceTimersByTimeAsync(500);

      expect(stats).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
