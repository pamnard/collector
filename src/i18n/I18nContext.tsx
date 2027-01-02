import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import {
  detectAppLocaleFromTag,
  isAppLocale,
  formatLocaleDateTime,
  translate,
  type AppLocale,
} from "@collector/shared";
import { getActiveLocale, setActiveLocale, t } from "./active-locale";

const LOCALE_STORAGE_KEY = "locale";

export function detectBrowserSystemLocale(): AppLocale {
  if (typeof navigator === "undefined") {
    return "en";
  }
  const tag =
    (Array.isArray(navigator.languages) && navigator.languages[0]) ||
    navigator.language;
  return detectAppLocaleFromTag(tag);
}

export function readCachedLocale(): AppLocale {
  if (typeof window === "undefined") {
    return "en";
  }
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isAppLocale(stored)) {
      return stored;
    }
  } catch {
    // Ignore storage access failures.
  }
  return detectBrowserSystemLocale();
}

export function writeCachedLocale(locale: AppLocale): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage access failures.
  }
}

interface I18nContextValue {
  locale: AppLocale;
  t: typeof t;
  formatDateTime: (iso: string) => string;
}

const defaultContextValue: I18nContextValue = {
  locale: "en",
  t,
  formatDateTime: (iso) => formatLocaleDateTime(iso, getActiveLocale()),
};

const I18nContext = createContext<I18nContextValue>(defaultContextValue);

export function I18nProvider({
  locale,
  children,
}: {
  locale: AppLocale;
  children: ReactNode;
}) {
  setActiveLocale(locale);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      t: (key, ...args) => translate(locale, key, ...args),
      formatDateTime: (iso) => formatLocaleDateTime(iso, locale),
    }),
    [locale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
