"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type {
  CreateIntegrationRequest,
  Integration,
  UpdateIntegrationRequest,
} from "@openbase/contracts";
import { AlertCircle, CheckCircle2, Loader2, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/query-keys";
import { DeactivateIntegrationDialog } from "./deactivate-integration-dialog";
import { IntegrationFormDialog } from "./integration-form-dialog";
import { IntegrationsList } from "./integrations-list";
import { isIntegrationsPermissionDenied } from "./integrations-state";
import {
  useCreateIntegrationMutation,
  useDeactivateIntegrationMutation,
  useIntegrationsListQuery,
  useIntegrationSyncStatusQuery,
  useSyncIntegrationMutation,
  useUpdateIntegrationMutation,
} from "./use-integrations-queries";

export function IntegrationsManager() {
  const t = useTranslations("integrations");
  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const allegroParam = searchParams.get("allegro");
  const handledAllegroToastRef = useRef<string | null>(null);

  useEffect(() => {
    if (
      (allegroParam === "created" || allegroParam === "reconnected") &&
      handledAllegroToastRef.current !== allegroParam
    ) {
      handledAllegroToastRef.current = allegroParam;
      toast.success(
        allegroParam === "reconnected"
          ? t("oauthCallback.reconnectedToastTitle")
          : t("oauthCallback.connectedToastTitle"),
        t("oauthCallback.connectedToastDescription"),
      );
      router.replace("/integrations", { scroll: false });
    }
  }, [allegroParam, router, t, toast]);

  const listQuery = useIntegrationsListQuery();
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
    readonly outboxEventId: string;
    readonly name: string;
  } | null>(null);

  const syncStatusQuery = useIntegrationSyncStatusQuery(
    activeSyncJob?.integrationId ?? null,
    activeSyncJob?.outboxEventId ?? null,
  );
  const lastInvalidatedSyncIdRef = useRef<string | null>(null);

  useEffect(() => {
    const status = syncStatusQuery.data?.status;
    if (!activeSyncJob || status !== "PROCESSED") {
      return;
    }
    if (lastInvalidatedSyncIdRef.current === activeSyncJob.outboxEventId) {
      return;
    }
    lastInvalidatedSyncIdRef.current = activeSyncJob.outboxEventId;
    void queryClient.invalidateQueries({
      queryKey: queryKeys.integrations.all(),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.orders.all(),
    });
  }, [activeSyncJob, queryClient, syncStatusQuery.data?.status]);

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
    setActiveSyncJob(null);
    syncMutation.mutate(integration.id, {
      onSuccess: (queued) => {
        setActiveSyncJob({
          integrationId: queued.integrationId,
          outboxEventId: queued.outboxEventId,
          name: integration.name,
        });
      },
    });
  };

  const canCreate = !isIntegrationsPermissionDenied(listQuery.error);
  const syncStatus = syncStatusQuery.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" onClick={handleOpenCreate} disabled={!canCreate}>
          <Plus aria-hidden="true" className="size-4" />
          <span>{t("actions.addIntegration")}</span>
        </Button>
      </div>

      {activeSyncJob ? (
        syncStatus?.status === "FAILED" ? (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <div className="flex items-start gap-2">
              <AlertCircle
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
              <div className="space-y-0.5">
                <p className="font-medium">
                  {t("syncFailedTitle", { name: activeSyncJob.name })}
                </p>
                <p>{syncStatus.lastError ?? t("syncFailedFallback")}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("actions.dismissSyncNotice")}
              onClick={() => setActiveSyncJob(null)}
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        ) : syncStatus?.status === "PROCESSED" ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-300"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
              <span>
                {t("syncCompletedNotice", { name: activeSyncJob.name })}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("actions.dismissSyncNotice")}
              onClick={() => setActiveSyncJob(null)}
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        ) : (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-300"
          >
            <div className="flex items-center gap-2">
              {syncStatus?.status === "PROCESSING" ? (
                <Loader2
                  aria-hidden="true"
                  className="size-4 shrink-0 animate-spin"
                />
              ) : (
                <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
              )}
              <span>
                {syncStatus?.status === "PROCESSING"
                  ? t("syncProcessingNotice", { name: activeSyncJob.name })
                  : t("syncQueuedNotice", { name: activeSyncJob.name })}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("actions.dismissSyncNotice")}
              onClick={() => setActiveSyncJob(null)}
            >
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        )
      ) : null}

      {syncMutation.error ? (
        <ProblemAlert error={syncMutation.error} title={t("syncErrorTitle")} />
      ) : null}

      <IntegrationsList
        integrations={listQuery.data?.data ?? []}
        isPending={listQuery.isPending}
        isFetching={listQuery.isFetching}
        syncingIntegrationId={
          syncMutation.isPending ? (syncMutation.variables ?? null) : null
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
        isPending={createMutation.isPending || updateMutation.isPending}
        error={editingIntegration ? updateMutation.error : createMutation.error}
        onOpenChange={handleFormOpenChange}
        onCreate={handleCreate}
        onUpdate={handleUpdate}
      />

      <DeactivateIntegrationDialog
        integration={deactivatingIntegration}
        isPending={deactivateMutation.isPending}
        error={deactivateMutation.error}
        onOpenChange={handleDeactivateOpenChange}
        onConfirm={handleConfirmDeactivate}
      />
    </div>
  );
}
