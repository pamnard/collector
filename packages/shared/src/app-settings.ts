import { z } from "zod";
import { navFilterSettingSchema } from "./folders.js";

export const APP_SETTINGS_VERSION = 1;

export const APP_LOCALES = ["en", "ru"] as const;
export const appLocaleSchema = z.enum(APP_LOCALES);
export type AppLocale = z.infer<typeof appLocaleSchema>;

export function isAppLocale(value: unknown): value is AppLocale {
  return appLocaleSchema.safeParse(value).success;
}

export function detectAppLocaleFromTag(
  tag: string | null | undefined,
): AppLocale {
  const normalized = tag?.trim().toLowerCase() ?? "";
  return normalized === "ru" ||
    normalized.startsWith("ru-") ||
    normalized.startsWith("ru_")
    ? "ru"
    : "en";
}

export const appSettingsSchema = z.object({
  schema_version: z.number().int().default(APP_SETTINGS_VERSION),
  theme: z.enum(["light", "dark"]).default("light"),
  locale: appLocaleSchema.default("en"),
  active_vault_id: z.string().uuid().nullable().optional(),
  view_mode: z.enum(["grid", "table"]).default("grid"),
  table_column_visibility: z.record(z.string(), z.boolean()).default({}),
  nav_filter: navFilterSettingSchema.default("all"),
  nav_search: z.string().default(""),
  check_updates_on_start: z.boolean().default(false),
});

export type AppSettings = z.infer<typeof appSettingsSchema>;

export const DEFAULT_APP_SETTINGS: AppSettings = appSettingsSchema.parse({});

export const APP_SETTINGS_FILE = "settings.json";
