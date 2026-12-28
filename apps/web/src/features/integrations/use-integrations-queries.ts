"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  OrderSyncRunStatus,
  type CreateIntegrationRequest,
  type Integration,
  type ListOrderSyncRunsResponse,
  type ListProvidersResponse,
  type OAuthConfigResponse,
  type OAuthExchangeRequest,
  type OAuthExchangeResponse,
  type OAuthStartRequest,
  type OAuthStartResponse,
  type SyncIntegrationResponse,
  type UpdateIntegrationRequest,
} from "@openbase/contracts";
import { useIntegrationsListQuery } from "@/hooks/use-integration-queries";
import {
  createIntegration,
  deactivateIntegration,
  exchangeProviderOAuth,
  getIntegrationSyncStatus,
  getProviderOAuthConfig,
  listIntegrationOrderSyncRuns,
  listIntegrationProviders,
  startProviderOAuth,
  syncIntegrationOrders,
  updateIntegration,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const FAST_SYNC_POLL_INTERVAL_MS = 750;
const STEADY_SYNC_POLL_INTERVAL_MS = 2000;
const FAST_POLL_WINDOW_MS = 10_000;

export { useIntegrationsListQuery };

export function useIntegrationProvidersQuery(enabled = true) {
  return useQuery<ListProvidersResponse, Error>({
    queryKey: queryKeys.integrations.providers(),
    queryFn: ({ signal }) => listIntegrationProviders(signal),
    enabled,
    staleTime: 5 * 60_000,
  });
}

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
    onSuccess: (run) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.integrations.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.integrations.syncRuns(run.integrationId),
      });
    },
  });
}

export function useIntegrationSyncRunsQuery(integrationId: string | null) {
  return useQuery<ListOrderSyncRunsResponse, Error>({
    queryKey: queryKeys.integrations.syncRuns(integrationId ?? "__none__"),
    queryFn: ({ signal }) => {
      if (!integrationId) {
        throw new Error("Integration ID is required.");
      }
      return listIntegrationOrderSyncRuns(integrationId, signal);
    },
    enabled: Boolean(integrationId),
  });
}

export function useIntegrationSyncStatusQuery(
  integrationId: string | null,
  syncRunId: string | null,
) {
  return useQuery({
    queryKey: queryKeys.integrations.syncStatus(
      integrationId ?? "__none__",
      syncRunId ?? "__none__",
    ),
    queryFn: ({ signal }) => {
      if (!integrationId || !syncRunId) {
        throw new Error("Integration ID and syncRunId are required.");
      }
      return getIntegrationSyncStatus(integrationId, syncRunId, signal);
    },
    enabled: Boolean(integrationId && syncRunId),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (
        data?.status === OrderSyncRunStatus.COMPLETED ||
        data?.status === OrderSyncRunStatus.FAILED
      ) {
        return false;
      }
      if (data?.createdAt) {
        const ageMs = Date.now() - new Date(data.createdAt).getTime();
        if (Number.isFinite(ageMs) && ageMs <= FAST_POLL_WINDOW_MS) {
          return FAST_SYNC_POLL_INTERVAL_MS;
        }
      }
      return STEADY_SYNC_POLL_INTERVAL_MS;
    },
  });
}

export function useProviderOAuthConfigQuery(
  provider: string | null,
  enabled = true,
) {
  const normalized = provider?.trim().toUpperCase() ?? "";
  return useQuery<OAuthConfigResponse, Error>({
    queryKey: queryKeys.integrations.oauthConfig(normalized || "__none__"),
    queryFn: ({ signal }) => getProviderOAuthConfig(normalized, signal),
    enabled: enabled && normalized.length > 0,
    staleTime: 5 * 60_000,
  });
}

export function useStartProviderOAuthMutation() {
  return useMutation<
    OAuthStartResponse,
    Error,
    { readonly provider: string; readonly payload: OAuthStartRequest }
  >({
    mutationFn: ({ provider, payload }) =>
      startProviderOAuth(provider, payload),
  });
}

export function useExchangeProviderOAuthMutation() {
  const queryClient = useQueryClient();

  return useMutation<
    OAuthExchangeResponse,
    Error,
    { readonly provider: string; readonly payload: OAuthExchangeRequest }
  >({
    mutationFn: ({ provider, payload }) =>
      exchangeProviderOAuth(provider, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.integrations.all(),
      });
    },
  });
}
