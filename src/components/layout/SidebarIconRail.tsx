import { Folder, Hash, Link2Off, Moon, Search, Settings, Sun } from "lucide-react";
import { useI18n } from "../../i18n";
import type { Theme } from "../../hooks/useTheme";
import type { SidebarMode } from "../../types/sidebar-mode";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../ui/sidebar";

interface SidebarIconRailProps {
  mode: SidebarMode;
  onModeChange: (mode: SidebarMode) => void;
  /** Active when main content is the wanted-links report page — not a sidebar panel mode. */
  wantedLinksActive: boolean;
  /** Red dot on the wanted-links rail icon when the vault has broken targets. */
  wantedLinksPresent: boolean;
  onOpenWantedLinks: () => void;
  theme: Theme;
  onToggleTheme: () => void;
}

const NAV_ITEMS: Array<{
  mode: Exclude<SidebarMode, "settings">;
  labelKey: "nav.collections" | "nav.tags" | "nav.search";
  icon: typeof Folder;
}> = [
  { mode: "collections", labelKey: "nav.collections", icon: Folder },
  { mode: "tags", labelKey: "nav.tags", icon: Hash },
  { mode: "search", labelKey: "nav.search", icon: Search },
];

const railButtonClassName =
  "!size-12 max-w-none justify-center rounded-none p-0 text-neutral-500 hover:bg-transparent hover:text-neutral-500 dark:text-neutral-400 dark:hover:bg-transparent dark:hover:text-neutral-400 active:bg-transparent dark:active:bg-transparent data-active:bg-transparent data-active:text-neutral-500 dark:data-active:bg-transparent dark:data-active:text-neutral-400 data-open:hover:bg-transparent dark:data-open:hover:bg-transparent [&_svg]:size-5";

function CollectorMark({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      className={className}
      aria-hidden
    >
      <path
        fill="currentColor"
        d="M 29 0 H 71 V 88 L 50 67 L 29 88 Z"
      />
    </svg>
  );
}

export function SidebarIconRail({
  mode,
  onModeChange,
  wantedLinksActive,
  wantedLinksPresent,
  onOpenWantedLinks,
  theme,
  onToggleTheme,
}: SidebarIconRailProps) {
  const { t } = useI18n();
  const themeLabel =
    theme === "dark" ? t("nav.enableLightTheme") : t("nav.enableDarkTheme");

  return (
    <div className="flex h-full shrink-0">
      <div className="flex h-full w-12 flex-col text-neutral-500 dark:text-neutral-400">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center">
          <CollectorMark className="size-full text-indigo-500" />
          <span className="sr-only">Collector</span>
        </div>

        <SidebarContent className="px-0">
          <SidebarGroup className="p-0">
            <SidebarGroupContent>
              <SidebarMenu>
                {NAV_ITEMS.map((item) => {
                  const label = t(item.labelKey);
                  return (
                    <SidebarMenuItem key={item.mode}>
                      <SidebarMenuButton
                        tooltip={{ children: label, hidden: false }}
                        isActive={mode === item.mode && !wantedLinksActive}
                        onClick={() => onModeChange(item.mode)}
                        className={railButtonClassName}
                      >
                        <item.icon size={20} strokeWidth={2.5} />
                        <span className="sr-only">{label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
                <SidebarMenuItem>
                  <SidebarMenuButton
                    tooltip={{ children: t("nav.brokenLinks"), hidden: false }}
                    isActive={wantedLinksActive}
                    onClick={onOpenWantedLinks}
                    className={railButtonClassName}
                  >
                    <span className="relative inline-flex">
                      <Link2Off size={20} strokeWidth={2.5} />
                      {wantedLinksPresent ? (
                        <span
                          className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-red-500 ring-2 ring-white dark:ring-neutral-900"
                          aria-hidden
                        />
                      ) : null}
                    </span>
                    <span className="sr-only">
                      {t("nav.brokenLinks")}
                      {wantedLinksPresent
                        ? t("nav.brokenLinksPresentSuffix")
                        : ""}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="p-0">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={{ children: themeLabel, hidden: false }}
                isActive={false}
                onClick={onToggleTheme}
                className={railButtonClassName}
              >
                {theme === "dark" ? (
                  <Sun size={20} strokeWidth={2.5} />
                ) : (
                  <Moon size={20} strokeWidth={2.5} />
                )}
                <span className="sr-only">{themeLabel}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={{ children: t("nav.settings"), hidden: false }}
                isActive={mode === "settings"}
                onClick={() => onModeChange("settings")}
                className={railButtonClassName}
              >
                <Settings size={20} strokeWidth={2.5} />
                <span className="sr-only">{t("nav.settings")}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </div>
      <div
        aria-hidden
        className="w-px shrink-0 self-stretch bg-black/10 dark:bg-white/10"
      />
    </div>
  );
}
