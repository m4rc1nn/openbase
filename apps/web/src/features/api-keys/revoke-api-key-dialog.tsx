"use client";

import type { ApiKeySummary } from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";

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

  return (
    <ConfirmActionDialog
      open={Boolean(apiKey)}
      title={t("revokeDialog.title")}
      description={
        apiKey
          ? t("revokeDialog.description", {
              name: apiKey.name,
              prefix: apiKey.keyPrefix,
            })
          : null
      }
      confirmLabel={t("revokeDialog.confirm")}
      pendingLabel={t("revokeDialog.submitting")}
      errorTitle={t("revokeDialog.errorTitle")}
      isPending={isPending}
      confirmDisabled={!apiKey || apiKey.revokedAt !== null}
      error={error}
      onOpenChange={onOpenChange}
      onConfirm={() => {
        if (apiKey) {
          onConfirm(apiKey);
        }
      }}
    />
  );
}
