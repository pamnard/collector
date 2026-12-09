import type { CollectorApiError } from "../errors.js";

/** Tear-down handle (#364). Prefer `.unsubscribe()`; also callable for React effect cleanup. */
export type Subscription = (() => void) & { unsubscribe(): void };

export interface ServiceSubscribeHandlers {
  onError?: (scope: string, error: CollectorApiError) => void;
}
