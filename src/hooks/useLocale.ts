import type { AppLocale } from "@collector/shared";
import { useAppSettings } from "../context/AppSettingsContext";

export function useLocale(): {
  locale: AppLocale;
  setLocale: (locale: AppLocale) => Promise<void>;
} {
  const { settings, setLocale } = useAppSettings();
  return { locale: settings.locale, setLocale };
}
