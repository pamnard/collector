import { formatLocaleDate, type AppLocale } from "@collector/shared";
import { getActiveLocale } from "../i18n";

export function formatItemDate(
  iso: string,
  locale: AppLocale = getActiveLocale(),
): string {
  return formatLocaleDate(iso, locale);
}
