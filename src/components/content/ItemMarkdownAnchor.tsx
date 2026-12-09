import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { decodeItemPathHref } from "@collector/core";
import { cn } from "../../lib/utils";
import { ExternalAnchor } from "./ExternalAnchor";
import { InternalNoteAnchor } from "./InternalNoteAnchor";
import { classifyItemMarkdownHref } from "./item-markdown-href";

type ItemMarkdownAnchorProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  children?: ReactNode;
  node?: unknown;
};

/** Translucent bottom border instead of native underline (#434324e). */
export const ITEM_MARKDOWN_LINK_BORDER_CLASS =
  "!border-b !border-indigo-400/50 !no-underline";

/** Same border underline; redder text/border for missing targets. */
export const UNRESOLVED_LINK_CLASS =
  "!border-b !border-red-400/60 !text-red-400 !no-underline dark:!border-red-400/50 dark:!text-red-400";

export function ItemMarkdownAnchor({
  href,
  children,
  onClick,
  onAuxClick,
  className,
  node: _node,
  ...props
}: ItemMarkdownAnchorProps) {
  const kind = classifyItemMarkdownHref(href);

  if (kind === "external") {
    return (
      <ExternalAnchor
        {...props}
        href={href}
        className={cn(ITEM_MARKDOWN_LINK_BORDER_CLASS, className)}
        onClick={onClick}
        onAuxClick={onAuxClick}
        tooltip={href || undefined}
      >
        {children}
      </ExternalAnchor>
    );
  }

  if (kind === "unresolved") {
    return (
      <a
        {...props}
        href={href}
        className={cn(UNRESOLVED_LINK_CLASS, className)}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          onClick?.(event);
          event.preventDefault();
        }}
        onAuxClick={(event: MouseEvent<HTMLAnchorElement>) => {
          onAuxClick?.(event);
          event.preventDefault();
        }}
      >
        {children}
      </a>
    );
  }

  if (!href) {
    return (
      <a
        {...props}
        href={href}
        className={cn(ITEM_MARKDOWN_LINK_BORDER_CLASS, className)}
        onClick={onClick}
        onAuxClick={onAuxClick}
      >
        {children}
      </a>
    );
  }

  const decoded = decodeItemPathHref(href);
  const itemId = decoded.startsWith("/item/")
    ? decoded.slice("/item/".length)
    : decoded;

  return (
    <InternalNoteAnchor
      {...props}
      href={href}
      itemId={itemId}
      navigateTo={decoded}
      className={cn(ITEM_MARKDOWN_LINK_BORDER_CLASS, className)}
      onClick={onClick}
      onAuxClick={onAuxClick}
    >
      {children}
    </InternalNoteAnchor>
  );
}
