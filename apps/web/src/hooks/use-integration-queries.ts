"use client";

import { useQuery } from "@tanstack/react-query";
import { listIntegrations, listIntegrationSummaries } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export function useIntegrationsListQuery() {
  return useQuery({
    queryKey: queryKeys.integrations.list(),
    queryFn: ({ signal }) => listIntegrations(signal),
    staleTime: 60_000,
    retry: false,
  });
}

export function useIntegrationSummariesQuery() {
  return useQuery({
    queryKey: queryKeys.integrations.summaries(),
    queryFn: ({ signal }) => listIntegrationSummaries(signal),
    staleTime: 60_000,
    retry: false,
  });
}
