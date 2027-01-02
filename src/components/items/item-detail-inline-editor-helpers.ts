import { translate, type AppLocale, type ContentType } from "@collector/shared";
import {
  FileText,
  Link2,
  Calendar,
  Hash,
  ToggleLeft,
  Braces,
  Folder,
  Tags,
  Type,
} from "lucide-react";
import type { PropertyKind } from "../../lib/frontmatter-property-kind";

export function getContentTypeLabel(
  type: ContentType,
  locale: AppLocale = "en",
): string {
  return translate(locale, `contentTypes.${type}`);
}

export const KIND_ICON: Record<PropertyKind, typeof Type> = {
  text: Type,
  url: Link2,
  date: Calendar,
  datetime: Calendar,
  number: Hash,
  boolean: ToggleLeft,
  tags: Tags,
  folder: Folder,
  content_type: FileText,
  json: Braces,
};

export type ProductPropertyKey =
  | "description"
  | "content_type"
  | "url"
  | "folder_path"
  | "tags"
  | "created_at"
  | "updated_at";

export function getProductPropertyLabel(
  key: ProductPropertyKey,
  locale: AppLocale = "en",
): string {
  if (key === "url") {
    return translate(locale, "item.form.url");
  }
  return translate(locale, `item.fields.${key}`);
}

export const PRODUCT_PROPERTY_ROWS: ProductPropertyKey[] = [
  "description",
  "content_type",
  "url",
  "folder_path",
  "tags",
  "created_at",
  "updated_at",
];

/** YYYY-MM-DD for `<input type="date">` when value starts with an ISO date. */
export function toDateInputValue(value: unknown): string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)
    ? value.slice(0, 10)
    : "";
}

/** First 16 chars (`YYYY-MM-DDTHH:mm`) for `<input type="datetime-local">`. */
export function toDatetimeLocalInputValue(iso: string): string {
  return iso.length >= 16 ? iso.slice(0, 16) : "";
}

export function fromDatetimeLocalInput(
  local: string,
  errorLabel: string,
): string {
  if (!local) {
    throw new Error(`${errorLabel}: empty datetime not allowed`);
  }
  return new Date(local).toISOString();
}

export function foreignNumberInputValue(value: unknown): number {
  return typeof value === "number" ? value : Number(value) || 0;
}

export function foreignTextInputValue(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}
