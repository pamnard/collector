import { decodeItemPathHref } from "@collector/core";

/** Extract vault-relative item id from `/item/<id>` pathname (same decode as markdown anchors). */
export function routeItemIdFromPathname(pathname: string): string | null {
  const decoded = decodeItemPathHref(pathname);
  if (!decoded.startsWith("/item/")) {
    return null;
  }
  const id = decoded.slice("/item/".length);
  return id.length > 0 ? id : null;
}
