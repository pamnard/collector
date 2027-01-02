import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { Copy, FileText } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { decodeItemPathHref } from "@collector/core";
import { useAlerts } from "../alerts/AlertBusProvider";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { useI18n } from "../../i18n";
import { copyTextToClipboard } from "../../lib/desktop-media-actions";

type InternalNoteAnchorProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  children?: ReactNode;
  /** Vault item id used for `[[id]]` clipboard copy (without leading `/item/`). */
  itemId: string;
  /** Optional override for navigation path (defaults to decoded `href`). */
  navigateTo?: string;
};

export function InternalNoteAnchor({
  href,
  children,
  className,
  onClick,
  onAuxClick,
  itemId,
  navigateTo,
  ...props
}: InternalNoteAnchorProps) {
  const navigate = useNavigate();
  const alerts = useAlerts();
  const { t } = useI18n();
  const targetPath =
    navigateTo ?? decodeItemPathHref(href ?? `/item/${itemId}`);

  const go = () => {
    navigate(targetPath);
  };

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    go();
  };

  const handleAuxClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onAuxClick?.(event);
    if (event.defaultPrevented || event.button !== 1) {
      return;
    }
    event.preventDefault();
    go();
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger
        className={cn("select-auto", className)}
        render={
          <a
            {...props}
            href={href}
            onClick={handleClick}
            onAuxClick={handleAuxClick}
          />
        }
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onClick={go}>
          <FileText size={16} />
          {t("content.openNote")}
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => {
            void copyTextToClipboard(
              alerts,
              `[[${itemId}]]`,
              t("content.linkCopied"),
              t("content.linkCopyFailed"),
            );
          }}
        >
          <Copy size={16} />
          {t("content.copyInternalLink")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
