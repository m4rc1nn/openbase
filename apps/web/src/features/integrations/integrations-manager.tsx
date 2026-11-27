"use client";

import { useState } from "react";
import type {
  CreateIntegrationRequest,
  Integration,
  UpdateIntegrationRequest,
} from "@openbase/contracts";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { DeactivateIntegrationDialog } from "./deactivate-integration-dialog";
import { IntegrationFormDialog } from "./integration-form-dialog";
import { IntegrationsList } from "./integrations-list";
import { isIntegrationsPermissionDenied } from "./integrations-state";
import {
  useCreateIntegrationMutation,
  useDeactivateIntegrationMutation,
  useIntegrationsListQuery,
  useUpdateIntegrationMutation,
} from "./use-integrations-queries";

export function IntegrationsManager() {
  const t = useTranslations("integrations");

  const listQuery = useIntegrationsListQuery();
  const createMutation = useCreateIntegrationMutation();
  const updateMutation = useUpdateIntegrationMutation();
  const deactivateMutation = useDeactivateIntegrationMutation();

  const [formDialogOpen, setFormDialogOpen] = useState(false);
  const [editingIntegration, setEditingIntegration] =
    useState<Integration | null>(null);
  const [deactivatingIntegration, setDeactivatingIntegration] =
    useState<Integration | null>(null);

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

  const canCreate = !isIntegrationsPermissionDenied(listQuery.error);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" onClick={handleOpenCreate} disabled={!canCreate}>
          <Plus aria-hidden="true" className="size-4" />
          <span>{t("actions.addIntegration")}</span>
        </Button>
      </div>

      <IntegrationsList
        integrations={listQuery.data?.data ?? []}
        isPending={listQuery.isPending}
        isFetching={listQuery.isFetching}
        error={listQuery.error}
        onRetry={() => {
          void listQuery.refetch();
        }}
        onCreateClick={handleOpenCreate}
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
