import type { AppLocale } from "./app-settings.js";
import { translate } from "./i18n/translate.js";
import {
  generateCoverJobType,
  itemDerivedRefreshJobType,
  itemExtractAutoJobType,
} from "./job-types.js";

/** Synthetic id prefix for failures that happened before a job row existed. */
export const ENQUEUE_FAILED_ID_PREFIX = "enqueue-failed:";

/** AlertStack summary — no raw job-type ids for known paths. */
export function permanentFailureSummary(
  jobType: string,
  error: string,
  locale: AppLocale = "en",
): string {
  if (jobType === itemDerivedRefreshJobType.id) {
    if (/failed to download|localizeRemoteDisplayAssets|ENAMETOOLONG/i.test(error)) {
      return translate(locale, "service.jobDerivedDownloadFailed");
    }
    return translate(locale, "service.jobDerivedRefreshFailed");
  }
  if (jobType === itemExtractAutoJobType.id) {
    return translate(locale, "service.jobExtractAutoFailed");
  }
  if (jobType === generateCoverJobType.id) {
    return translate(locale, "service.jobGenerateCoverFailed");
  }
  return translate(locale, "service.jobGenericFailed", { jobType });
}
