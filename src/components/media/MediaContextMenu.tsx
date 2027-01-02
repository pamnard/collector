import type { ReactNode } from "react";
import {
  Copy,
  ExternalLink,
  FolderOpen,
  Save,
} from "lucide-react";
import { useAlerts } from "../alerts/AlertBusProvider";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useI18n } from "../../i18n";
import {
  copyVaultImageToClipboard,
  openVaultMediaInDefaultApp,
  revealVaultMediaInFileManager,
  saveVaultMediaFileAs,
} from "../../lib/desktop-media-actions";

export type MediaContextMenuKind = "image" | "video" | "audio" | "file";

export function mediaContextMenuKind(mediaType: string): MediaContextMenuKind {
  if (mediaType === "video" || mediaType === "audio" || mediaType === "image") {
    return mediaType;
  }
  return "file";
}

export interface MediaContextMenuProps {
  sourcePath?: string | null;
  kind: MediaContextMenuKind;
  filename?: string;
  children: ReactNode;
  className?: string;
  onOpenChange?: (open: boolean) => void;
}

export function MediaContextMenu({
  sourcePath,
  kind,
  filename,
  children,
  className,
  onOpenChange,
}: MediaContextMenuProps) {
  const alerts = useAlerts();
  const { t } = useI18n();
  const path = sourcePath?.trim() || null;
  if (!path) {
    return <>{children}</>;
  }

  const isImage = kind === "image";

  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger className={className ?? "block min-w-0"}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent>
        {isImage ? (
          <ContextMenuItem
            onClick={() => {
              void copyVaultImageToClipboard(alerts, path);
            }}
          >
            <Copy size={16} />
            {t("media.copyImage")}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem
          onClick={() => {
            void saveVaultMediaFileAs(alerts, path, filename);
          }}
        >
          <Save size={16} />
          {t("media.saveAs")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          onClick={() => {
            void openVaultMediaInDefaultApp(alerts, path);
          }}
        >
          <ExternalLink size={16} />
          {t("media.openInDefaultApp")}
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => {
            void revealVaultMediaInFileManager(alerts, path);
          }}
        >
          <FolderOpen size={16} />
          {t("media.revealInFolder")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
