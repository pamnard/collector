import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";

export interface ItemRenameDialogProps {
  open: boolean;
  currentTitle: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (nextTitle: string) => void;
}

export function ItemRenameDialog({
  open,
  currentTitle,
  busy,
  onOpenChange,
  onConfirm,
}: ItemRenameDialogProps) {
  const { t } = useI18n();
  const [value, setValue] = useState(currentTitle);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (open) {
      setValue(currentTitle);
    } else {
      submittingRef.current = false;
    }
  }, [open, currentTitle]);

  useEffect(() => {
    if (!busy) {
      submittingRef.current = false;
    }
  }, [busy]);

  const confirm = () => {
    if (busy || submittingRef.current || !value.trim()) {
      return;
    }
    submittingRef.current = true;
    onConfirm(value);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (busy) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{t("item.renameTitle")}</DialogTitle>
          <DialogDescription>
            {t("item.renameDescription", {
              title: currentTitle.trim() || t("item.fallbackTitle"),
            })}
          </DialogDescription>
        </DialogHeader>
        <Input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          disabled={busy}
          autoFocus
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              confirm();
            }
          }}
        />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            disabled={busy || !value.trim()}
            onClick={confirm}
          >
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
