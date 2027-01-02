import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAlerts } from "../alerts/AlertBusProvider";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useI18n } from "../../i18n";
import {
  copyTextToClipboard,
  openExternalHref,
} from "../../lib/desktop-media-actions";
import {
  handleExternalLinkAuxClick,
  handleExternalLinkClick,
} from "../../utils/open-external-url";

type ExternalAnchorProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  children?: ReactNode;
  node?: unknown;
  /** When set, shows a cursor-following tooltip with this text. */
  tooltip?: string;
};

export function ExternalAnchor({
  href,
  children,
  onClick,
  onAuxClick,
  className,
  tooltip,
  node: _node,
  ...props
}: ExternalAnchorProps) {
  const alerts = useAlerts();
  const { t } = useI18n();

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) {
      return;
    }
    handleExternalLinkClick(event, href, openUrl);
  };

  const handleAuxClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onAuxClick?.(event);
    if (event.defaultPrevented) {
      return;
    }
    handleExternalLinkAuxClick(event, href, openUrl);
  };

  if (!href) {
    return (
      <a
        {...props}
        href={href}
        target={props.target ?? "_blank"}
        rel={props.rel ?? "noopener noreferrer"}
        className={className}
        onClick={handleClick}
        onAuxClick={handleAuxClick}
      >
        {children}
      </a>
    );
  }

  const anchorProps = {
    ...props,
    href,
    target: props.target ?? "_blank",
    rel: props.rel ?? "noopener noreferrer",
    onClick: handleClick,
    onAuxClick: handleAuxClick,
  };

  return (
    <ContextMenu>
      {tooltip ? (
        <Tooltip trackCursorAxis="both">
          <TooltipTrigger
            render={
              <ContextMenuTrigger
                className={cn("select-auto", className)}
                render={<a {...anchorProps} />}
              />
            }
          >
            {children}
          </TooltipTrigger>
          <TooltipContent side="bottom">{tooltip}</TooltipContent>
        </Tooltip>
      ) : (
        <ContextMenuTrigger
          className={cn("select-auto", className)}
          render={<a {...anchorProps} />}
        >
          {children}
        </ContextMenuTrigger>
      )}
      <ContextMenuContent>
        <ContextMenuItem
          onClick={() => {
            void openExternalHref(alerts, href);
          }}
        >
          <ExternalLink size={16} />
          {t("content.openInBrowser")}
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => {
            void copyTextToClipboard(
              alerts,
              href,
              t("content.linkCopied"),
              t("content.linkCopyFailed"),
            );
          }}
        >
          <Copy size={16} />
          {t("content.copyLink")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
