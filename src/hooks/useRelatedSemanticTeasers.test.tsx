import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DerivedCatchUpStatus, FindSimilarItemsResult } from "@collector/api";
import {
  AlertBusProvider,
  useAlertEntries,
} from "../components/alerts/AlertBusProvider";
import { useRelatedSemanticTeasers } from "./useRelatedSemanticTeasers";

const status = (s: "idle" | "running", completed = 0): DerivedCatchUpStatus => ({
  vaultId: s === "running" ? "v1" : null,
  status: "idle",
  pending: 0,
  running: 0,
  embeddings: { status: s, ready: 0, total: s === "running" ? 2 : 0, completed },
});

let completed = 0;
let emit: (s: DerivedCatchUpStatus) => void;
const findSimilarItems = vi.fn<() => Promise<FindSimilarItemsResult>>();
const mockService = {
  index: {
    getDerivedCatchUpStatus: () => status("idle"),
    subscribeDerivedCatchUpStatus: (cb: typeof emit) => {
      emit = cb;
      return () => {};
    },
  },
  items: {
    findSimilarItems: () => findSimilarItems(),
    hydrate: async function* (ids: string[]) {
      for (const id of ids) {
        yield {
          id,
          title: id,
          description: "",
          content_type: "note",
          created_at: "2020-01-01T00:00:00.000Z",
        };
      }
    },
  },
};
const shell = {
  itemPruneSignal: null,
  itemLiveSignal: null,
  isItemLeavingAfterDelete: () => false,
};

vi.mock("../services/collector-client", () => ({
  getCollectorService: () => mockService,
  getUiSession: () => ({
    thumbnails: { resolveItemThumbnailPaths: async () => new Map() },
  }),
}));
vi.mock("../components/layout/AppLayout", () => ({ useShell: () => shell }));

function wrapper({ children }: { children: ReactNode }) {
  return <AlertBusProvider>{children}</AlertBusProvider>;
}

function render() {
  return renderHook(
    () => ({
      related: useRelatedSemanticTeasers({ id: "self.md" }, 0),
      alerts: useAlertEntries(),
    }),
    { wrapper },
  );
}

function finishIndexing() {
  act(() => emit(status("running", completed)));
  completed += 1;
  act(() => emit(status("idle", completed)));
}

const unavailable: FindSimilarItemsResult = {
  status: "unavailable",
  reason: "model-not-ready",
};
const found: FindSimilarItemsResult = {
  status: "ready",
  hits: [{ id: "other.md", score: 0.9 }],
};

describe("useRelatedSemanticTeasers", () => {
  beforeEach(() => {
    findSimilarItems.mockReset();
    completed = 0;
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("settles hidden and without alerts while the model is not ready", async () => {
    findSimilarItems.mockResolvedValue(unavailable);
    const { result } = render();
    await waitFor(() => expect(result.current.related.ready).toBe(true));
    expect(result.current.related.teasers).toBeNull();
    expect(result.current.alerts).toHaveLength(0);
  });

  it("shows recommendations after indexing finishes and keeps them", async () => {
    findSimilarItems.mockResolvedValue(unavailable);
    const { result } = render();
    await waitFor(() => expect(result.current.related.ready).toBe(true));

    findSimilarItems.mockResolvedValue(found);
    finishIndexing();
    expect(result.current.related.ready).toBe(true);
    await waitFor(() =>
      expect(result.current.related.teasers?.map((t) => t.id)).toEqual([
        "other.md",
      ]),
    );

    finishIndexing();
    expect(findSimilarItems).toHaveBeenCalledTimes(2);
  });

  it("refreshes after a pass too short to be seen as running", async () => {
    findSimilarItems.mockResolvedValue(unavailable);
    const { result } = render();
    await waitFor(() => expect(result.current.related.ready).toBe(true));
    findSimilarItems.mockResolvedValue(found);
    act(() => emit(status("idle", 1)));
    await waitFor(() => expect(result.current.related.teasers).toHaveLength(1));
  });

  it("refreshes when indexing finishes during the initial load", async () => {
    let release!: (r: FindSimilarItemsResult) => void;
    findSimilarItems
      .mockReturnValueOnce(new Promise((r) => (release = r)))
      .mockResolvedValue(found);
    const { result } = render();
    finishIndexing();
    await act(async () => release(unavailable));
    await waitFor(() => expect(result.current.related.teasers).toHaveLength(1));
  });

  it("still reports real lookup failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    findSimilarItems.mockRejectedValue(new Error("boom"));
    const { result } = render();
    await waitFor(() => expect(result.current.alerts).toHaveLength(1));
  });
});
