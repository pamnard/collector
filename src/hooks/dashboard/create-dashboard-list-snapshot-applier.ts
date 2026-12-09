import type { Dispatch, SetStateAction } from "react";
import type { ItemFile } from "@collector/shared";
import {
  applyDashboardListSnapshot,
  bodyStampsForOrderedIds,
  orderedIds,
  type DashboardListSnapshot,
} from "../../lib/dashboard-commit";
import type { CoverController } from "../../lib/cover-controller";
import type { CoverMaps } from "../../lib/cover-maps";

export type DashboardListSnapshotApplierDeps = {
  covers: CoverController;
  itemIdsRef: { current: string[] };
  itemsByIdRef: { current: Map<string, ItemFile> };
  bodyStampsRef: { current: Map<string, string> };
  streamEndOffsetRef: { current: number };
  totalCountRef: { current: number };
  committedItemsRef: { current: ItemFile[] };
  committedTotalCountRef: { current: number };
  committedBodyStampsRef: { current: Map<string, string> };
  setItemIds: Dispatch<SetStateAction<string[]>>;
  setItemsById: Dispatch<SetStateAction<Map<string, ItemFile>>>;
  setStreamEndOffset: Dispatch<SetStateAction<number>>;
  setTotalCount: Dispatch<SetStateAction<number>>;
  setCommittedItems: Dispatch<SetStateAction<ItemFile[]>>;
  setCommittedTotalCount: Dispatch<SetStateAction<number>>;
  setCommittedHasMore: Dispatch<SetStateAction<boolean>>;
};

/** Wire `applyDashboardListSnapshot` to React state + refs (#655). */
export function createDashboardListSnapshotApplier(
  deps: DashboardListSnapshotApplierDeps,
): (snapshot: DashboardListSnapshot) => void {
  return (snapshot: DashboardListSnapshot) => {
    applyDashboardListSnapshot(snapshot, {
      setItemIds: (ids) => {
        deps.itemIdsRef.current = ids;
        deps.setItemIds(ids);
      },
      setItemsById: (byId) => {
        deps.itemsByIdRef.current = byId;
        deps.setItemsById(byId);
      },
      setBodyStamps: (stamps) => {
        deps.bodyStampsRef.current = stamps;
      },
      setStreamEndOffset: (end) => {
        deps.streamEndOffsetRef.current = end;
        deps.setStreamEndOffset(end);
      },
      setTotalCount: (nextTotal) => {
        deps.totalCountRef.current = nextTotal;
        deps.setTotalCount(nextTotal);
      },
      setCommittedItems: (items) => {
        deps.committedItemsRef.current = items;
        deps.setCommittedItems(items);
        deps.committedBodyStampsRef.current = bodyStampsForOrderedIds(
          deps.bodyStampsRef.current,
          orderedIds(items),
        );
      },
      setCommittedTotalCount: (nextTotal) => {
        deps.committedTotalCountRef.current = nextTotal;
        deps.setCommittedTotalCount(nextTotal);
      },
      setCommittedHasMore: deps.setCommittedHasMore,
      setCoverMaps: (maps: CoverMaps) => {
        deps.covers.replaceMaps(maps);
      },
    });
  };
}
