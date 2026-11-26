"use client";

import type { ApiKeySummary } from "@openbase/contracts";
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

export interface RevokeApiKeyDialogProps {
  readonly apiKey: ApiKeySummary | null;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: (apiKey: ApiKeySummary) => void;
}

export function RevokeApiKeyDialog({
  apiKey,
  isPending,
  error,
  onOpenChange,
  onConfirm,
}: RevokeApiKeyDialogProps) {
  const t = useTranslations("apiKeys");
  const tCommon = useTranslations("common");
  const open = Boolean(apiKey);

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
            <span>{t("revokeDialog.title")}</span>
          </DialogTitle>
          <DialogDescription>
            {apiKey
              ? t("revokeDialog.description", {
                  name: apiKey.name,
                  prefix: apiKey.keyPrefix,
                })
              : null}
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <p className="font-medium">{t("revokeDialog.errorTitle")}</p>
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
            disabled={isPending || !apiKey || apiKey.revokedAt !== null}
            onClick={() => {
              if (apiKey) {
                onConfirm(apiKey);
              }
            }}
          >
            {isPending
              ? t("revokeDialog.submitting")
              : t("revokeDialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
