import { useEffect, useState } from "react";
import {
  useAlerts,
  useDismissAlertsOnUnmount,
} from "../alerts/AlertBusProvider";
import { errorMessage } from "../alerts/alert-store";
import { EMPTY_ITEM_FORM, type ItemFormValues } from "../../types/item";
import { useI18n } from "../../i18n";
import { ItemForm } from "./ItemForm";
import { rememberItems } from "../../lib/item-known-preview";
import { getCollectorService } from "../../services/collector-client";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";

const CREATE_ITEM_ERROR_ID = "create-item-error";

interface CreateItemDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (itemId: string) => void;
  /** Vault-relative folder path to prefill; omit for product default (Inbox). */
  initialFolderPath?: string;
}

export function CreateItemDialog({
  open,
  onOpenChange,
  onCreated,
  initialFolderPath,
}: CreateItemDialogProps) {
  const alerts = useAlerts();
  const { t } = useI18n();
  useDismissAlertsOnUnmount([CREATE_ITEM_ERROR_ID]);
  const [values, setValues] = useState<ItemFormValues>(() => ({
    ...EMPTY_ITEM_FORM,
    folder_path: initialFolderPath ?? EMPTY_ITEM_FORM.folder_path,
  }));
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setValues({
        ...EMPTY_ITEM_FORM,
        folder_path: initialFolderPath ?? EMPTY_ITEM_FORM.folder_path,
      });
    }
  }, [open, initialFolderPath]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!values.title.trim()) {
      return;
    }

    setIsSaving(true);
    alerts.dismiss(CREATE_ITEM_ERROR_ID);

    try {
      const item = await getCollectorService().items.createItem({
        title: values.title.trim(),
        description: values.description.trim(),
        url: values.url.trim() || null,
        content_type: values.content_type,
        content: values.content.trim() || null,
        folder_path: values.folder_path.trim() || undefined,
      });
      rememberItems([item]);
      onCreated(item.id);
    } catch (err: unknown) {
      alerts.upsert(CREATE_ITEM_ERROR_ID, {
        tone: "danger",
        message: errorMessage(err),
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (isSaving) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        className="sm:max-w-lg max-h-[90vh] overflow-y-auto"
        showCloseButton={!isSaving}
      >
        <form onSubmit={handleSubmit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("item.newItemTitle")}</DialogTitle>
          </DialogHeader>

          <ItemForm values={values} onChange={setValues} />

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={isSaving || !values.title.trim()}
            >
              {isSaving ? t("common.saving") : t("common.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
