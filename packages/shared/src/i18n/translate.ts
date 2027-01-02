import type { AppLocale } from "../app-settings.js";
import { en } from "./locales/en.js";
import { ru } from "./locales/ru.js";
import type {
  TranslationCatalog,
  TranslationKey,
  TranslationParams,
} from "./types.js";

const CATALOGS: Record<AppLocale, TranslationCatalog> = {
  en,
  ru,
};

function resolveEntry(catalog: TranslationCatalog, key: string): unknown {
  let current: unknown = catalog;
  for (const part of key.split(".")) {
    if (current === null || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function translate<K extends TranslationKey>(
  locale: AppLocale,
  key: K,
  ...args: TranslationParams<K> extends never
    ? []
    : [params: TranslationParams<K>]
): string {
  const entry =
    resolveEntry(CATALOGS[locale] ?? CATALOGS.en, key) ??
    resolveEntry(CATALOGS.en, key);

  if (typeof entry === "function") {
    return (entry as (params: unknown) => string)(args[0]);
  }
  if (typeof entry === "string") {
    return entry;
  }
  return key;
}
