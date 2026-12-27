"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  IntegrationStatus,
  IntegrationType,
  OrderSyncRunStatus,
  type CreateIntegrationRequest,
  type Integration,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import { AlertCircle, CheckCircle2, Loader2, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/openbase/page-header";
import {
  ProblemAlert,
  TechnicalDetailsDisclosure,
} from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { useHumanError } from "@/lib/api/use-human-error";
import { queryKeys } from "@/lib/query-keys";
import { DeactivateIntegrationDialog } from "./deactivate-integration-dialog";
import { IntegrationFormDialog } from "./integration-form-dialog";
import { IntegrationsList } from "./integrations-list";
import { isIntegrationsPermissionDenied } from "./declarative-form-state";
import {
  useCreateIntegrationMutation,
  useDeactivateIntegrationMutation,
  useIntegrationProvidersQuery,
  useIntegrationsListQuery,
  useIntegrationSyncRunsQuery,
  useIntegrationSyncStatusQuery,
  useSyncIntegrationMutation,
  useUpdateIntegrationMutation,
} from "./use-integrations-queries";

export function IntegrationsManager() {
  const t = useTranslations("integrations");
  const { presentWorkerError } = useHumanError();
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const connectedProvider = searchParams.get("connected");
  const connectedMode = searchParams.get("mode");
  const handledConnectToastRef = useRef<string | null>(null);

  useEffect(() => {
    const key =
      connectedProvider && connectedMode
        ? `${connectedProvider}:${connectedMode}`
        : null;
    if (
      key &&
      (connectedMode === "created" || connectedMode === "reconnected") &&
      handledConnectToastRef.current !== key
    ) {
      handledConnectToastRef.current = key;
      toast.success(
        connectedMode === "reconnected"
          ? t("oauthCallback.reconnectedToastTitle")
          : t("oauthCallback.connectedToastTitle"),
        t("oauthCallback.connectedToastDescription"),
      );
      router.replace("/integrations", { scroll: false });
    }
  }, [connectedMode, connectedProvider, router, t, toast]);

  const listQuery = useIntegrationsListQuery();
  const providersQuery = useIntegrationProvidersQuery();
  const createMutation = useCreateIntegrationMutation();
  const updateMutation = useUpdateIntegrationMutation();
  const deactivateMutation = useDeactivateIntegrationMutation();
  const syncMutation = useSyncIntegrationMutation();

  const [formDialogOpen, setFormDialogOpen] = useState(false);
  const [editingIntegration, setEditingIntegration] =
    useState<Integration | null>(null);
  const [deactivatingIntegration, setDeactivatingIntegration] =
    useState<Integration | null>(null);
  const [activeSyncJob, setActiveSyncJob] = useState<{
    readonly integrationId: string;
    readonly syncRunId: string;
    readonly name: string;
  } | null>(null);
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(null);

  const primaryActiveMarketplace = useMemo(
    () =>
      (listQuery.data?.data ?? []).find(
        (item) =>
          item.type === IntegrationType.MARKETPLACE &&
          item.status === IntegrationStatus.ACTIVE,
      ) ?? null,
    [listQuery.data],
  );

  const recentRunsQuery = useIntegrationSyncRunsQuery(
    primaryActiveMarketplace?.id ?? null,
  );

  const resumedSyncJob = useMemo(() => {
    if (!primaryActiveMarketplace) {
      return null;
    }
    const runs = recentRunsQuery.data?.data ?? [];
    const active = runs.find(
      (run) =>
        run.status === OrderSyncRunStatus.PENDING ||
        run.status === OrderSyncRunStatus.RUNNING,
    );
    if (active) {
      return {
        integrationId: active.integrationId,
        syncRunId: active.id,
        name: primaryActiveMarketplace.name,
      };
    }
    const latest = runs[0];
    if (
      latest &&
      latest.status === OrderSyncRunStatus.FAILED &&
      latest.id !== dismissedRunId
    ) {
      return {
        integrationId: latest.integrationId,
        syncRunId: latest.id,
        name: primaryActiveMarketplace.name,
      };
    }
    return null;
  }, [dismissedRunId, primaryActiveMarketplace, recentRunsQuery.data]);

  const effectiveSyncJob = activeSyncJob ?? resumedSyncJob;

  const syncStatusQuery = useIntegrationSyncStatusQuery(
    effectiveSyncJob?.integrationId ?? null,
    effectiveSyncJob?.syncRunId ?? null,
  );
  const lastInvalidatedSyncIdRef = useRef<string | null>(null);

  useEffect(() => {
    const status = syncStatusQuery.data?.status;
    if (!effectiveSyncJob || status !== OrderSyncRunStatus.COMPLETED) {
      return;
    }
    if (lastInvalidatedSyncIdRef.current === effectiveSyncJob.syncRunId) {
      return;
    }
    lastInvalidatedSyncIdRef.current = effectiveSyncJob.syncRunId;
    void queryClient.invalidateQueries({
      queryKey: queryKeys.integrations.all(),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.orders.all(),
    });
  }, [effectiveSyncJob, queryClient, syncStatusQuery.data?.status]);

  const handleOpenCreate = () => {
    createMutation.reset();
    updateMutation.reset();
    setEditingIntegration(null);
    setFormDialogOpen(true);
  };

  const handleOpenEdit = (integration: Integration) => {
    createMutation.reset();
    updateMutation.reset();
    setEditingIntegration(integration);
    setFormDialogOpen(true);
  };

  const handleFormOpenChange = (nextOpen: boolean) => {
    setFormDialogOpen(nextOpen);
    if (!nextOpen) {
      setEditingIntegration(null);
      createMutation.reset();
      updateMutation.reset();
    }
  };

  const handleCreate = (payload: CreateIntegrationRequest) => {
    createMutation.mutate(payload, {
      onSuccess: () => {
        setFormDialogOpen(false);
        setEditingIntegration(null);
      },
    });
  };

  const handleUpdate = (
    integrationId: string,
    payload: UpdateIntegrationRequest,
  ) => {
    updateMutation.mutate(
      { integrationId, payload },
      {
        onSuccess: () => {
          setFormDialogOpen(false);
          setEditingIntegration(null);
        },
      },
    );
  };

  const handleDeactivateOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setDeactivatingIntegration(null);
      deactivateMutation.reset();
    }
  };

  const handleConfirmDeactivate = (integration: Integration) => {
    deactivateMutation.mutate(integration.id, {
      onSuccess: () => {
        setDeactivatingIntegration(null);
      },
    });
  };

  const handleSync = (integration: Integration) => {
    syncMutation.reset();
    setDismissedRunId(null);
    setActiveSyncJob(null);
    syncMutation.mutate(integration.id, {
      onSuccess: (run) => {
        queryClient.setQueryData(
          queryKeys.integrations.syncStatus(run.integrationId, run.id),
          run,
        );
        setActiveSyncJob({
          integrationId: run.integrationId,
          syncRunId: run.id,
          name: integration.name,
        });
      },
    });
  };

  const canCreate = !isIntegrationsPermissionDenied(listQuery.error);
  const syncStatus = syncStatusQuery.data;
  const isSyncRunning =
    syncStatus?.status === OrderSyncRunStatus.PENDING ||
    syncStatus?.status === OrderSyncRunStatus.RUNNING;
  const dismissSyncBanner = () => {
    if (effectiveSyncJob) {
      setDismissedRunId(effectiveSyncJob.syncRunId);
    }
    setActiveSyncJob(null);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("pageTitle")}
        description={t("pageSubtitle")}
        hideDescriptionOnMobile
        actions={
          <Button
            type="button"
            size="sm"
            onClick={handleOpenCreate}
            disabled={!canCreate}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            <span>{t("actions.addIntegration")}</span>
          </Button>
        }
      />

      {effectiveSyncJob ? (
        syncStatus?.status === OrderSyncRunStatus.FAILED ? (
          (() => {
            const presented = presentWorkerError(
              syncStatus.errorCode,
              syncStatus.errorMessage,
              { operationKind: "dispatch" },
            );
            return (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <AlertCircle
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium break-words">
                      {t("syncFailedTitle", { name: effectiveSyncJob.name })}
                    </p>
                    <p className="break-words">{presented.description}</p>
                    {presented.technicalDetails ? (
                      <TechnicalDetailsDisclosure
                        details={presented.technicalDetails}
                      />
                    ) : null}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("actions.dismissSyncNotice")}
                  onClick={dismissSyncBanner}
                >
                  <X aria-hidden="true" className="size-3.5" />
                </Button>
              </div>
            );
          })()
        ) : syncStatus?.status === OrderSyncRunStatus.COMPLETED ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-300"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
              <div className="space-y-0.5">
                <p className="font-medium">
                  {t("syncCompletedNotice", { name: effectiveSyncJob.name })}
                </p>
                <p className="tabular-nums opacity-90">
                  {t("syncCounters", {
                    fetched: syncStatus.fetchedCount,
                    persisted: syncStatus.persistedCount,
                    pages: syncStatus.pagesProcessed,
                  })}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("actions.dismissSyncNotice")}
              onClick={dismissSyncBanner}
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        ) : (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-3 rounded-lg border border-blue-500/40 bg-blue-500/10 p-3 text-xs text-blue-900 dark:text-blue-200"
          >
            <div className="flex items-center gap-2">
              <Loader2
                aria-hidden="true"
                className="size-4 shrink-0 animate-spin"
              />
              <div className="space-y-0.5">
                <p className="font-medium">
                  {syncStatus?.status === OrderSyncRunStatus.RUNNING
                    ? t("syncProcessingNotice", { name: effectiveSyncJob.name })
                    : t("syncQueuedNotice", { name: effectiveSyncJob.name })}
                </p>
                {syncStatus && syncStatus.pagesProcessed > 0 ? (
                  <p className="tabular-nums opacity-90">
                    {t("syncCounters", {
                      fetched: syncStatus.fetchedCount,
                      persisted: syncStatus.persistedCount,
                      pages: syncStatus.pagesProcessed,
                    })}
                  </p>
                ) : null}
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("actions.dismissSyncNotice")}
              onClick={dismissSyncBanner}
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        )
      ) : null}

      {syncMutation.error ? (
        <ProblemAlert
          error={syncMutation.error}
          operationKind="dispatch"
          title={t("syncErrorTitle")}
        />
      ) : null}

      <IntegrationsList
        integrations={listQuery.data?.data ?? []}
        providers={providersQuery.data?.data ?? []}
        isPending={listQuery.isPending}
        isFetching={listQuery.isFetching}
        syncingIntegrationId={
          syncMutation.isPending
            ? (syncMutation.variables ?? null)
            : isSyncRunning
              ? (effectiveSyncJob?.integrationId ?? null)
              : null
        }
        error={listQuery.error}
        onRetry={() => {
          void listQuery.refetch();
        }}
        onCreateClick={handleOpenCreate}
        onSync={handleSync}
        onEdit={handleOpenEdit}
        onDeactivate={(integration) => {
          deactivateMutation.reset();
          setDeactivatingIntegration(integration);
        }}
      />

      <IntegrationFormDialog
        open={formDialogOpen}
        integration={editingIntegration}
        providers={providersQuery.data?.data ?? []}
        availableIntegrations={listQuery.data?.data ?? []}
        isPending={createMutation.isPending || updateMutation.isPending}
        error={editingIntegration ? updateMutation.error : createMutation.error}
        onOpenChange={handleFormOpenChange}
        onCreate={handleCreate}
        onUpdate={handleUpdate}
      />

      <DeactivateIntegrationDialog
        integration={deactivatingIntegration}
        dependentCouriers={
          deactivatingIntegration &&
          deactivatingIntegration.type === IntegrationType.MARKETPLACE
            ? (listQuery.data?.data ?? []).filter(
                (item) =>
                  item.status !== IntegrationStatus.INACTIVE &&
                  item.parentIntegrationId === deactivatingIntegration.id,
              )
            : []
        }
        isPending={deactivateMutation.isPending}
        error={deactivateMutation.error}
        onOpenChange={handleDeactivateOpenChange}
        onConfirm={handleConfirmDeactivate}
      />
    </div>
  );
}
