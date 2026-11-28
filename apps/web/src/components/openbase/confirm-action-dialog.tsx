"use client";

import type { ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ProblemAlert } from "./problem-alert";

export interface ConfirmActionDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description: ReactNode;
  readonly confirmLabel: string;
  readonly pendingLabel: string;
  readonly errorTitle: string;
  readonly isPending: boolean;
  readonly confirmDisabled?: boolean;
  readonly error: Error | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
  readonly children?: ReactNode;
}

export function ConfirmActionDialog({
  open,
  title,
  description,
  confirmLabel,
  pendingLabel,
  errorTitle,
  isPending,
  confirmDisabled = false,
  error,
  onOpenChange,
  onConfirm,
  children,
}: ConfirmActionDialogProps) {
  const tCommon = useTranslations("common");

  const handleOpenChange = (nextOpen: boolean) => {
    if (!isPending) {
      onOpenChange(nextOpen);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle
              aria-hidden="true"
              className="size-4 shrink-0 text-destructive"
            />
            <span>{title}</span>
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {children}

        {error ? <ProblemAlert error={error} title={errorTitle} /> : null}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            autoFocus
            disabled={isPending}
            onClick={() => handleOpenChange(false)}
          >
            {tCommon("cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={isPending || confirmDisabled}
            onClick={onConfirm}
          >
            {isPending ? pendingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
