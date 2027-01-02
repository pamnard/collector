import type { AppLocale } from "../app-settings.js";

const RU_DATE: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
};
const EN_DATE: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  year: "numeric",
};
const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

const DATE_FORMATTERS: Record<AppLocale, Intl.DateTimeFormat> = {
  ru: new Intl.DateTimeFormat("ru-RU", RU_DATE),
  en: new Intl.DateTimeFormat("en-US", EN_DATE),
};
const DATE_TIME_FORMATTERS: Record<AppLocale, Intl.DateTimeFormat> = {
  ru: new Intl.DateTimeFormat("ru-RU", { ...RU_DATE, ...TIME }),
  en: new Intl.DateTimeFormat("en-US", { ...EN_DATE, ...TIME, hour12: false }),
};

function format(formatter: Intl.DateTimeFormat, iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : formatter.format(date);
}

export function formatLocaleDate(iso: string, locale: AppLocale = "en"): string {
  return format(DATE_FORMATTERS[locale], iso);
}

export function formatLocaleDateTime(
  iso: string,
  locale: AppLocale = "en",
): string {
  return format(DATE_TIME_FORMATTERS[locale], iso);
}
