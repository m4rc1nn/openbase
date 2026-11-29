"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AllegroOAuthConfigResponse,
  AllegroOAuthExchangeRequest,
  AllegroOAuthExchangeResponse,
  AllegroOAuthStartRequest,
  AllegroOAuthStartResponse,
  CreateIntegrationRequest,
  Integration,
  SyncIntegrationResponse,
  UpdateIntegrationRequest,
} from "@openbase/contracts";
import { useIntegrationsListQuery } from "@/hooks/use-order-queries";
import {
  createIntegration,
  deactivateIntegration,
  exchangeAllegroOAuth,
  getAllegroOAuthConfig,
  getIntegrationSyncStatus,
  startAllegroOAuth,
  syncIntegrationOrders,
  updateIntegration,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const SYNC_POLL_INTERVAL_MS = 2000;

export { useIntegrationsListQuery };

export function useCreateIntegrationMutation() {
  const queryClient = useQueryClient();

  return useMutation<Integration, Error, CreateIntegrationRequest>({
    mutationFn: (payload) => createIntegration(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.integrations.all(),
      });
    },
  });
}

export interface UpdateIntegrationVariables {
  readonly integrationId: string;
  readonly payload: UpdateIntegrationRequest;
}

export function useUpdateIntegrationMutation() {
  const queryClient = useQueryClient();

  return useMutation<Integration, Error, UpdateIntegrationVariables>({
    mutationFn: ({ integrationId, payload }) =>
      updateIntegration(integrationId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.integrations.all(),
      });
    },
  });
}

export function useDeactivateIntegrationMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (integrationId: string) => deactivateIntegration(integrationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.integrations.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.orders.all(),
      });
    },
  });
}

export function useSyncIntegrationMutation() {
  const queryClient = useQueryClient();

  return useMutation<SyncIntegrationResponse, Error, string>({
    mutationFn: (integrationId) => syncIntegrationOrders(integrationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.integrations.all(),
      });
    },
  });
}

export function useIntegrationSyncStatusQuery(
  integrationId: string | null,
  outboxEventId: string | null,
) {
  return useQuery({
    queryKey: queryKeys.integrations.syncStatus(
      integrationId ?? "__none__",
      outboxEventId ?? "__none__",
    ),
    queryFn: ({ signal }) => {
      if (!integrationId || !outboxEventId) {
        throw new Error("Integration ID and outboxEventId are required.");
      }
      return getIntegrationSyncStatus(integrationId, outboxEventId, signal);
    },
    enabled: Boolean(integrationId && outboxEventId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "PROCESSED" || status === "FAILED") {
        return false;
      }
      return SYNC_POLL_INTERVAL_MS;
    },
  });
}

export function useAllegroOAuthConfigQuery(enabled = true) {
  return useQuery<AllegroOAuthConfigResponse, Error>({
    queryKey: queryKeys.integrations.allegroOAuthConfig(),
    queryFn: ({ signal }) => getAllegroOAuthConfig(signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useStartAllegroOAuthMutation() {
  return useMutation<
    AllegroOAuthStartResponse,
    Error,
    AllegroOAuthStartRequest
  >({
    mutationFn: (payload) => startAllegroOAuth(payload),
  });
}

export function useExchangeAllegroOAuthMutation() {
  const queryClient = useQueryClient();

  return useMutation<
    AllegroOAuthExchangeResponse,
    Error,
    AllegroOAuthExchangeRequest
  >({
    mutationFn: (payload) => exchangeAllegroOAuth(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.integrations.all(),
      });
    },
  });
}
