import type { JobPermanentFailure, JobsPort } from "@collector/api";
import {
  ENQUEUE_FAILED_ID_PREFIX,
  permanentFailureSummary,
  translate,
} from "@collector/shared";
import type { AlertsApi } from "../components/alerts/alert-store";
import { getActiveLocale } from "../i18n/active-locale.ts";

function resolveFailureSummary(failure: JobPermanentFailure): string {
  const locale = getActiveLocale();
  if (failure.id.startsWith(ENQUEUE_FAILED_ID_PREFIX)) {
    return translate(locale, "service.jobEnqueueFailed");
  }
  return permanentFailureSummary(failure.type, failure.detail ?? "", locale);
}

/**
 * Map a terminal job failure onto AlertStack. Isolated from React and the
 * CollectorService singleton so tests do not load the web host.
 */
export function subscribeJobPermanentFailureAlerts(
  jobs: Pick<JobsPort, "subscribeJobPermanentFailure">,
  alerts: Pick<AlertsApi, "upsert">,
): () => void {
  return jobs.subscribeJobPermanentFailure((failure) => {
    alerts.upsert(`job-failed-${failure.id}`, {
      tone: "danger",
      dismissible: true,
      message: resolveFailureSummary(failure),
      detail: failure.detail,
    });
  }).unsubscribe;
}
