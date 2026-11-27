"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreateApiKeyRequest,
  CreateApiKeyResponse,
  ListApiKeysResponse,
} from "@openbase/contracts";
import { createApiKey, listApiKeys, revokeApiKey } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export function useApiKeysListQuery() {
  return useQuery<ListApiKeysResponse, Error>({
    queryKey: queryKeys.apiKeys.list(),
    queryFn: ({ signal }) => listApiKeys(signal),
    retry: false,
  });
}

export function useCreateApiKeyMutation() {
  const queryClient = useQueryClient();

  return useMutation<CreateApiKeyResponse, Error, CreateApiKeyRequest>({
    mutationFn: (payload) => createApiKey(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.apiKeys.all(),
      });
    },
  });
}

export function useRevokeApiKeyMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (apiKeyId: string) => revokeApiKey(apiKeyId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.apiKeys.all(),
      });
    },
  });
}
