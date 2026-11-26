"use client";

import { useState } from "react";
import type {
  ApiKeySummary,
  CreateApiKeyRequest,
  CreateApiKeyResponse,
} from "@openbase/contracts";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { classifyApiKeysError } from "./api-keys-state";
import { ApiKeysTable } from "./api-keys-table";
import { CreateApiKeyDialog } from "./create-api-key-dialog";
import { RevokeApiKeyDialog } from "./revoke-api-key-dialog";
import {
  useApiKeysListQuery,
  useCreateApiKeyMutation,
  useRevokeApiKeyMutation,
} from "./use-api-keys-queries";

export function ApiKeysManager() {
  const t = useTranslations("apiKeys");

  const listQuery = useApiKeysListQuery();
  const createMutation = useCreateApiKeyMutation();
  const revokeMutation = useRevokeApiKeyMutation();

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [revealedSecret, setRevealedSecret] =
    useState<CreateApiKeyResponse | null>(null);
  const [revokingKey, setRevokingKey] = useState<ApiKeySummary | null>(null);

  const handleOpenCreate = () => {
    createMutation.reset();
    setRevealedSecret(null);
    setCreateDialogOpen(true);
  };

  const handleCreateDialogOpenChange = (nextOpen: boolean) => {
    setCreateDialogOpen(nextOpen);
    if (!nextOpen) {
      setRevealedSecret(null);
      createMutation.reset();
    }
  };

  const handleCreate = (payload: CreateApiKeyRequest) => {
    createMutation.mutate(payload, {
      onSuccess: (response) => {
        setRevealedSecret(response);
      },
    });
  };

  const handleRevokeOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setRevokingKey(null);
      revokeMutation.reset();
    }
  };

  const handleConfirmRevoke = (apiKey: ApiKeySummary) => {
    revokeMutation.mutate(apiKey.id, {
      onSuccess: () => {
        setRevokingKey(null);
      },
    });
  };

  const listErrorKind = classifyApiKeysError(listQuery.error);
  const canCreate =
    listErrorKind !== "machine_identity_forbidden" &&
    listErrorKind !== "permission_denied";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" onClick={handleOpenCreate} disabled={!canCreate}>
          <Plus aria-hidden="true" className="size-4" />
          <span>{t("actions.createKey")}</span>
        </Button>
      </div>

      <ApiKeysTable
        apiKeys={listQuery.data?.data ?? []}
        isPending={listQuery.isPending}
        isFetching={listQuery.isFetching}
        error={listQuery.error}
        onRetry={() => {
          void listQuery.refetch();
        }}
        onCreateClick={handleOpenCreate}
        onRevoke={(apiKey) => {
          revokeMutation.reset();
          setRevokingKey(apiKey);
        }}
      />

      <CreateApiKeyDialog
        open={createDialogOpen}
        isPending={createMutation.isPending}
        error={createMutation.error}
        createdResult={revealedSecret}
        onOpenChange={handleCreateDialogOpenChange}
        onCreate={handleCreate}
      />

      <RevokeApiKeyDialog
        apiKey={revokingKey}
        isPending={revokeMutation.isPending}
        error={revokeMutation.error}
        onOpenChange={handleRevokeOpenChange}
        onConfirm={handleConfirmRevoke}
      />
    </div>
  );
}
