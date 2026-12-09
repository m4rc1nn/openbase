"use client";

import { IntegrationStatus, type Integration } from "@openbase/contracts";
import { useTranslations } from "next-intl";
import { ConfirmActionDialog } from "@/components/openbase/confirm-action-dialog";

export interface DeactivateIntegrationDialogProps {
  readonly integration: Integration | null;
  readonly dependentCouriers?: readonly Integration[];
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: (integration: Integration) => void;
}

export function DeactivateIntegrationDialog({
  integration,
  dependentCouriers = [],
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
      {dependentCouriers.length > 0 ? (
        <div
          role="alert"
          className="mt-2 space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-950 dark:text-amber-200"
        >
          <p className="font-semibold">
            {t("deactivateDialog.cascadeTitle", {
              count: dependentCouriers.length,
            })}
          </p>
          <ul className="list-disc space-y-0.5 pl-4">
            {dependentCouriers.map((dep) => (
              <li key={dep.id}>{dep.name}</li>
            ))}
          </ul>
          <p>{t("deactivateDialog.cascadeNote")}</p>
        </div>
      ) : null}
    </ConfirmActionDialog>
  );
}
