import { Settings2 } from "lucide-react";
import { useI18n } from "../../i18n";
import {
  getSettingsNavGroupLabel,
  getSettingsSectionLabel,
  isPluginSettingsSection,
  type SettingsSection,
} from "../../types/sidebar-mode";
import { cn } from "../../lib/utils";
import { headerPathChrome } from "./header-chrome";

interface SettingsHeaderBreadcrumbsProps {
  section: SettingsSection;
}

export function SettingsHeaderBreadcrumbs({
  section,
}: SettingsHeaderBreadcrumbsProps) {
  const { locale, t } = useI18n();
  const sectionLabel = getSettingsSectionLabel(section, locale);
  const pluginGroup = isPluginSettingsSection(section);
  const pluginsGroupLabel = getSettingsNavGroupLabel(locale);

  return (
    <nav
      aria-label={t("header.breadcrumbsAria")}
      className={cn(
        headerPathChrome,
        "flex h-8 min-w-0 flex-1 items-center overflow-hidden",
      )}
    >
      <ol className="flex min-w-0 flex-1 items-center overflow-hidden text-sm">
        <li className="flex shrink-0 items-center overflow-hidden">
          <Settings2
            size={16}
            className="mr-3 shrink-0 text-neutral-500 dark:text-neutral-400"
            aria-hidden
          />
          <span
            className="text-neutral-500 dark:text-neutral-400"
            title={t("nav.settings")}
          >
            {t("nav.settings")}
          </span>
        </li>
        {pluginGroup ? (
          <li className="flex shrink-0 items-center overflow-hidden">
            <span
              className="mx-[1em] shrink-0 text-neutral-400 dark:text-neutral-500"
              aria-hidden
            >
              /
            </span>
            <span
              className="text-neutral-500 dark:text-neutral-400"
              title={pluginsGroupLabel}
            >
              {pluginsGroupLabel}
            </span>
          </li>
        ) : null}
        <li className="flex min-w-0 flex-1 items-center overflow-hidden">
          <span
            className="mx-[1em] shrink-0 text-neutral-400 dark:text-neutral-500"
            aria-hidden
          >
            /
          </span>
          <span
            className="min-w-0 flex-1 truncate font-medium text-neutral-900 dark:text-neutral-100"
            title={sectionLabel}
          >
            {sectionLabel}
          </span>
        </li>
      </ol>
    </nav>
  );
}
