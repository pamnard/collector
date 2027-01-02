import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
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

export interface FolderLeafNameDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  initialValue?: string;
  placeholder?: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (leafName: string) => void;
}

export function FolderLeafNameDialog({
  open,
  title,
  description,
  confirmLabel,
  initialValue = "",
  placeholder,
  busy,
  onOpenChange,
  onConfirm,
}: FolderLeafNameDialogProps) {
  const [value, setValue] = useState(initialValue);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (open) {
      setValue(initialValue);
    } else {
      submittingRef.current = false;
    }
  }, [open, initialValue]);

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
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          disabled={busy}
          autoFocus
          placeholder={placeholder}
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
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
