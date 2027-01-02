import { CONTENT_TYPES, type ContentType } from "@collector/shared";
import { useI18n } from "../../i18n";
import type { ItemFormValues } from "../../types/item";
import { FolderPicker } from "../folders/FolderPicker";
import { getContentTypeLabel } from "./item-detail-inline-editor-helpers";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";

interface ItemFormProps {
  values: ItemFormValues;
  onChange: (values: ItemFormValues) => void;
}

export function ItemForm({ values, onChange }: ItemFormProps) {
  const { locale, t } = useI18n();
  const update = <K extends keyof ItemFormValues>(
    key: K,
    value: ItemFormValues[K],
  ) => {
    onChange({ ...values, [key]: value });
  };

  return (
    <div className="space-y-4">
      <label className="block">
        <span className="text-sm font-medium">{t("item.form.title")}</span>
        <input
          type="text"
          required
          value={values.title}
          onChange={(event) => update("title", event.target.value)}
          className="mt-1 w-full rounded-lg border border-black/10 dark:border-white/10 bg-neutral-100/20 dark:bg-neutral-700/20 px-3 py-2 text-sm"
        />
      </label>

      <div>
        <span className="text-sm font-medium">{t("item.form.type")}</span>
        <Select
          value={values.content_type}
          onValueChange={(next) => {
            if (typeof next !== "string") {
              throw new Error("content_type must be a string");
            }
            update("content_type", next as ContentType);
          }}
          items={CONTENT_TYPES.map((type) => ({
            value: type,
            label: getContentTypeLabel(type, locale),
          }))}
        >
          <SelectTrigger className="mt-1 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="start">
            {CONTENT_TYPES.map((type) => (
              <SelectItem key={type} value={type}>
                {getContentTypeLabel(type, locale)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <label className="block">
        <span className="text-sm font-medium">{t("item.form.description")}</span>
        <textarea
          value={values.description}
          onChange={(event) => update("description", event.target.value)}
          rows={2}
          className="mt-1 w-full rounded-lg border border-black/10 dark:border-white/10 bg-neutral-100/20 dark:bg-neutral-700/20 px-3 py-2 text-sm resize-y"
        />
      </label>

      <label className="block">
        <span className="text-sm font-medium">URL</span>
        <input
          type="url"
          value={values.url}
          onChange={(event) => update("url", event.target.value)}
          placeholder="https://"
          className="mt-1 w-full rounded-lg border border-black/10 dark:border-white/10 bg-neutral-100/20 dark:bg-neutral-700/20 px-3 py-2 text-sm"
        />
      </label>

      <FolderPicker
        value={values.folder_path}
        onChange={(folder_path) => update("folder_path", folder_path)}
      />

      <label className="block">
        <span className="text-sm font-medium">{t("item.contentLabel")}</span>
        <textarea
          value={values.content}
          onChange={(event) => update("content", event.target.value)}
          rows={8}
          placeholder="Markdown…"
          className="mt-1 w-full rounded-lg border border-black/10 dark:border-white/10 bg-neutral-100/20 dark:bg-neutral-700/20 px-3 py-2 text-sm font-mono resize-y"
        />
      </label>
    </div>
  );
}
