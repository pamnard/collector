/**
 * Derived index catch-up status (#767).
 * Observes `itemDerivedRefresh` job queue depth — not VaultIndexSyncStatus.
 * Also carries embedding / related-items progress on the same channel.
 */

import type {
  DerivedCatchUpStatus,
  EmbeddingCatchUpStatus,
  JobStats,
  Subscription,
} from "@collector/api";
import { subscriptionFromTeardown } from "@collector/api";
import {
  itemDerivedRefreshJobType,
  refreshEmbeddingsJobType,
} from "@collector/shared";

export type { DerivedCatchUpStatus, EmbeddingCatchUpStatus } from "@collector/api";

const IDLE_EMBEDDINGS: EmbeddingCatchUpStatus = {
  status: "idle",
  ready: 0,
  total: 0,
  completed: 0,
};

const IDLE_STATUS: DerivedCatchUpStatus = {
  vaultId: null,
  status: "idle",
  pending: 0,
  running: 0,
  embeddings: { ...IDLE_EMBEDDINGS },
};

export function deriveCatchUpStatusFromJobStats(
  stats: JobStats,
  vaultId: string | null,
  options: {
    embeddingReconcileActive?: boolean;
    embeddingCoverage?: { ready: number; total: number } | null;
    /** Value kept while indexing runs, so it changes only on completion. */
    previousEmbeddingsCompleted?: number;
  } = {},
): DerivedCatchUpStatus {
  const typeStats = stats.byType[itemDerivedRefreshJobType.id];
  const pending = typeStats?.pending ?? 0;
  const running = typeStats?.running ?? 0;
  const active = pending + running > 0;

  const embStats = stats.byType[refreshEmbeddingsJobType.id];
  const embPending = embStats?.pending ?? 0;
  const embRunning = embStats?.running ?? 0;
  const embJobsActive = embPending + embRunning > 0;
  const embActive =
    embJobsActive || options.embeddingReconcileActive === true;

  let embeddings: EmbeddingCatchUpStatus = {
    ...IDLE_EMBEDDINGS,
    completed: embStats === undefined ? 0 : embStats.succeeded,
  };
  if (embActive) {
    const coverage = options.embeddingCoverage;
    embeddings = {
      status: "running",
      ready: coverage?.ready ?? 0,
      total: coverage?.total ?? 0,
      completed: options.previousEmbeddingsCompleted ?? 0,
    };
  }

  return {
    vaultId: active || embActive ? vaultId : null,
    status: active ? "running" : "idle",
    pending,
    running,
    embeddings,
  };
}

export interface DerivedCatchUpStatusStore {
  subscribe(onUpdate: (status: DerivedCatchUpStatus) => void): Subscription;
  get(): DerivedCatchUpStatus;
  set(next: DerivedCatchUpStatus): void;
}

export function createDerivedCatchUpStatusStore(
  initial: DerivedCatchUpStatus = IDLE_STATUS,
): DerivedCatchUpStatusStore {
  let status: DerivedCatchUpStatus = {
    ...initial,
    embeddings: { ...initial.embeddings },
  };
  const listeners = new Set<(status: DerivedCatchUpStatus) => void>();

  return {
    subscribe(onUpdate) {
      onUpdate(status);
      listeners.add(onUpdate);
      return subscriptionFromTeardown(() => {
        listeners.delete(onUpdate);
      });
    },
    get() {
      return status;
    },
    set(next) {
      if (next.embeddings === undefined) {
        throw new Error("DerivedCatchUpStatus.embeddings is required");
      }
      const prev = status;
      if (
        prev.vaultId === next.vaultId &&
        prev.status === next.status &&
        prev.pending === next.pending &&
        prev.running === next.running &&
        prev.embeddings.status === next.embeddings.status &&
        prev.embeddings.ready === next.embeddings.ready &&
        prev.embeddings.total === next.embeddings.total &&
        prev.embeddings.completed === next.embeddings.completed
      ) {
        return;
      }
      status = { ...next, embeddings: { ...next.embeddings } };
      for (const listener of listeners) {
        listener(status);
      }
    },
  };
}

const DERIVED_CATCH_UP_REFRESH_DEBOUNCE_MS = 100;
const EMBEDDING_COVERAGE_CACHE_MS = 2_000;

export function createDerivedCatchUpStatusRefresher(deps: {
  store: DerivedCatchUpStatusStore;
  stats: () => Promise<JobStats>;
  getActiveVaultId: () => string | null;
  isEmbeddingReconcileActive?: () => boolean;
  loadEmbeddingCoverage?: (
    vaultId: string,
  ) => Promise<{ ready: number; total: number } | null>;
}): {
  refresh: (immediate?: boolean) => Promise<void>;
  dispose: () => void;
} {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: Promise<void> | null = null;
  let disposed = false;
  let coverageCache: {
    vaultId: string;
    atMs: number;
    value: { ready: number; total: number } | null;
  } | null = null;

  async function flush(): Promise<void> {
    if (disposed) {
      return;
    }
    const stats = await deps.stats();
    if (disposed) {
      return;
    }
    const vaultId = deps.getActiveVaultId();
    const embeddingReconcileActive =
      deps.isEmbeddingReconcileActive?.() === true;
    const previousEmbeddingsCompleted = deps.store.get().embeddings.completed;
    const nextPreview = deriveCatchUpStatusFromJobStats(stats, vaultId, {
      embeddingReconcileActive,
      previousEmbeddingsCompleted,
    });
    const embActive = nextPreview.embeddings.status === "running";

    let embeddingCoverage: { ready: number; total: number } | null = null;
    if (embActive && vaultId && deps.loadEmbeddingCoverage) {
      const now = Date.now();
      if (
        coverageCache !== null &&
        coverageCache.vaultId === vaultId &&
        now - coverageCache.atMs < EMBEDDING_COVERAGE_CACHE_MS
      ) {
        embeddingCoverage = coverageCache.value;
      } else {
        embeddingCoverage = await deps.loadEmbeddingCoverage(vaultId);
        if (disposed) {
          return;
        }
        coverageCache = {
          vaultId,
          atMs: Date.now(),
          value: embeddingCoverage,
        };
      }
    }

    const next =
      embeddingCoverage === null
        ? nextPreview
        : deriveCatchUpStatusFromJobStats(stats, vaultId, {
            embeddingReconcileActive,
            embeddingCoverage,
            previousEmbeddingsCompleted,
          });
    deps.store.set(next);
  }

  return {
    refresh(immediate = false) {
      if (disposed) {
        return Promise.resolve();
      }
      if (immediate) {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        inflight = flush();
        return inflight;
      }
      if (timer) {
        return inflight ?? Promise.resolve();
      }
      inflight = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timer = null;
          void flush().then(resolve);
        }, DERIVED_CATCH_UP_REFRESH_DEBOUNCE_MS);
      });
      return inflight;
    },
    dispose() {
      disposed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
