import type { MutableRefObject, Dispatch, SetStateAction } from "react";
import type { ItemFile } from "@collector/shared";
import type { DashboardCommitToDisplaySink } from "./dashboard-commit-to-display";
import { reportServiceError } from "../services/runtime-error";

export type DashboardCommitSinkDeps = {
  setCommittedItems: Dispatch<SetStateAction<ItemFile[]>>;
  setCommittedTotalCount: Dispatch<SetStateAction<number>>;
  setCommittedHasMore: Dispatch<SetStateAction<boolean>>;
  committedItemsRef: MutableRefObject<ItemFile[]>;
  committedTotalCountRef: MutableRefObject<number>;
  committedBodyStampsRef: MutableRefObject<Map<string, string>>;
  writeQueryCache: DashboardCommitToDisplaySink["writeQueryCache"];
};

/** Build the React/ref sink for `runDashboardCommitToDisplay`. */
export function createDashboardCommitToDisplaySink(
  deps: DashboardCommitSinkDeps,
): DashboardCommitToDisplaySink {
  const {
    setCommittedItems,
    setCommittedTotalCount,
    setCommittedHasMore,
    committedItemsRef,
    committedTotalCountRef,
    committedBodyStampsRef,
    writeQueryCache,
  } = deps;

  return {
    applyImmediateCommitted(ordered, nextTotal, hasMore) {
      setCommittedItems(ordered);
      setCommittedTotalCount(nextTotal);
      setCommittedHasMore(hasMore);
      committedItemsRef.current = ordered;
      committedTotalCountRef.current = nextTotal;
    },
    applyHeldCommitted(ordered, nextTotal, hasMore) {
      setCommittedItems(ordered);
      setCommittedTotalCount(nextTotal);
      setCommittedHasMore(hasMore);
    },
    syncCommittedRefs(ordered, nextTotal) {
      committedItemsRef.current = ordered;
      committedTotalCountRef.current = nextTotal;
    },
    setCommittedBodyStamps(stamps) {
      committedBodyStampsRef.current = stamps;
    },
    writeQueryCache,
    onHeldCoverFlightError(err) {
      reportServiceError(
        "dashboard cover paths before held list reveal",
        err,
      );
    },
  };
}
