import {
  translate,
  type AppLocale,
  type TranslationKey,
  type TranslationParams,
} from "@collector/shared";

let activeLocale: AppLocale = "en";

export function getActiveLocale(): AppLocale {
  return activeLocale;
}

export function setActiveLocale(locale: AppLocale): void {
  activeLocale = locale;
}

export function t<K extends TranslationKey>(
  key: K,
  ...args: TranslationParams<K> extends never
    ? []
    : [params: TranslationParams<K>]
): string {
  return translate(activeLocale, key, ...args);
}
