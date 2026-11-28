"use client";

import { IntegrationStatus, type Integration } from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";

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

  return (
    <ConfirmActionDialog
      open={Boolean(integration)}
      title={t("deactivateDialog.title")}
      description={
        integration
          ? t("deactivateDialog.description", { name: integration.name })
          : null
      }
      confirmLabel={t("deactivateDialog.confirm")}
      pendingLabel={t("deactivateDialog.submitting")}
      errorTitle={t("deactivateDialog.errorTitle")}
      isPending={isPending}
      confirmDisabled={
        !integration || integration.status === IntegrationStatus.INACTIVE
      }
      error={error}
      onOpenChange={onOpenChange}
      onConfirm={() => {
        if (integration) {
          onConfirm(integration);
        }
      }}
    >
      <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
        <p>{t("deactivateDialog.scheduledNote")}</p>
        <p>{t("deactivateDialog.inflightNote")}</p>
      </div>
    </ConfirmActionDialog>
  );
}
