"use client";

import { IntegrationStatus, type Integration } from "@openbase/contracts";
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
import { isApiProblemError } from "@/lib/api/errors";

export interface DeactivateIntegrationDialogProps {
  readonly integration: Integration | null;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: (integration: Integration) => void;
}

export function DeactivateIntegrationDialog({
  integration,
  isPending,
  error,
  onOpenChange,
  onConfirm,
}: DeactivateIntegrationDialogProps) {
  const t = useTranslations("integrations");
  const tCommon = useTranslations("common");
  const open = Boolean(integration);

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
            <span>{t("deactivateDialog.title")}</span>
          </DialogTitle>
          <DialogDescription>
            {integration
              ? t("deactivateDialog.description", { name: integration.name })
              : null}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          <p>{t("deactivateDialog.scheduledNote")}</p>
          <p>{t("deactivateDialog.inflightNote")}</p>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <p className="font-medium">{t("deactivateDialog.errorTitle")}</p>
            <p className="mt-1">
              {isApiProblemError(error)
                ? (error.detail ?? error.title)
                : error.message}
            </p>
            {isApiProblemError(error) && error.correlationId ? (
              <p className="mt-1 font-mono opacity-80">
                {tCommon("correlationId", { id: error.correlationId })}
              </p>
            ) : null}
          </div>
        ) : null}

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
            disabled={
              isPending ||
              !integration ||
              integration.status === IntegrationStatus.INACTIVE
            }
            onClick={() => {
              if (integration) {
                onConfirm(integration);
              }
            }}
          >
            {isPending
              ? t("deactivateDialog.submitting")
              : t("deactivateDialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
