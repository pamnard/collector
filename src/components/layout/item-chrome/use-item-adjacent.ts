import { useEffect, useState } from "react";
import type { AdjacentItemsResult } from "@collector/api";
import { useItemPruneEffect } from "../../../hooks/useItemPruneEffect";
import { rememberTitles } from "../../../lib/item-known-preview";
import { getCollectorService } from "../../../services/collector-client";
import { useShell } from "../AppLayout";
import type { ItemChromeDomain } from "./types";

/**
 * Load neighbors from route id as soon as `/item/*` is open (view mode).
 * Does not wait for getItemById / domain.ready.
 */
export function useItemAdjacent(
  domain: ItemChromeDomain | null,
  routeItemId: string | null,
): AdjacentItemsResult | null {
  const { vaultRevision, itemPruneSignal, itemLiveSignal } = useShell();
  const [adjacent, setAdjacent] = useState<AdjacentItemsResult | null>(null);
  const mode = domain?.mode ?? "view";
  const status = domain?.status ?? "loading";
  const matchedLiveSeq =
    routeItemId && itemLiveSignal?.itemId === routeItemId
      ? itemLiveSignal.seq
      : 0;

  useEffect(() => {
    if (routeItemId === null || mode !== "view" || status === "error") {
      setAdjacent(null);
      return;
    }
    let cancelled = false;
    setAdjacent(null);
    void getCollectorService()
      .items.getAdjacentItems(routeItemId)
      .then((result) => {
        if (!cancelled) {
          const entries = [result.prev, result.next].flatMap((ref) =>
            ref ? [{ id: ref.id, title: ref.title }] : [],
          );
          if (entries.length > 0) {
            rememberTitles(entries);
          }
          setAdjacent(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAdjacent(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [routeItemId, mode, status, vaultRevision, matchedLiveSeq]);

  useItemPruneEffect(itemPruneSignal, (prunedId) => {
    setAdjacent((previous) => {
      if (previous === null) {
        return null;
      }
      const prev = previous.prev?.id === prunedId ? null : previous.prev;
      const next = previous.next?.id === prunedId ? null : previous.next;
      if (prev === previous.prev && next === previous.next) {
        return previous;
      }
      return { prev, next };
    });
  });

  return adjacent;
}
