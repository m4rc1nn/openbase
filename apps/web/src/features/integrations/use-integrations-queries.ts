"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateIntegrationRequest,
  Integration,
  UpdateIntegrationRequest,
} from "@openbase/contracts";
import { useIntegrationsListQuery } from "@/hooks/use-order-queries";
import {
  createIntegration,
  deactivateIntegration,
  updateIntegration,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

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
