"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  CreateIntegrationRequest,
  Integration,
  UpdateIntegrationRequest,
} from "@openbase/contracts";
import { CheckCircle2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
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
  const queryClient = useQueryClient();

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
  const [lastSyncedName, setLastSyncedName] = useState<string | null>(null);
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
    setLastSyncedName(null);
    setActiveSyncJob(null);
    syncMutation.mutate(integration.id, {
      onSuccess: (queued) => {
        setLastSyncedName(integration.name);
        setActiveSyncJob({
          integrationId: queued.integrationId,
          outboxEventId: queued.outboxEventId,
          name: integration.name,
        });
      },
    });
  };

  const canCreate = !isIntegrationsPermissionDenied(listQuery.error);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" onClick={handleOpenCreate} disabled={!canCreate}>
          <Plus aria-hidden="true" className="size-4" />
          <span>{t("actions.addIntegration")}</span>
        </Button>
      </div>

      {lastSyncedName ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-300"
        >
          <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
          <span>{t("syncQueuedNotice", { name: lastSyncedName })}</span>
        </div>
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
