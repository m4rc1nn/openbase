import type {
  CreateIntegrationRequest,
  Integration,
  ListIntegrationSummariesResponse,
  ListIntegrationsResponse,
  ListOrderSyncRunsResponse,
  ListProvidersResponse,
  OAuthConfigResponse,
  OAuthExchangeRequest,
  OAuthExchangeResponse,
  OAuthStartRequest,
  OAuthStartResponse,
  SyncIntegrationResponse,
  SyncIntegrationStatusResponse,
  UpdateIntegrationRequest,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function listIntegrationProviders(
  signal?: AbortSignal,
): Promise<ListProvidersResponse> {
  return apiRequest<ListProvidersResponse>("/v1/integrations/providers", {
    method: "GET",
    signal,
  });
}

export function listIntegrations(
  signal?: AbortSignal,
): Promise<ListIntegrationsResponse> {
  return apiRequest<ListIntegrationsResponse>("/v1/integrations", {
    method: "GET",
    signal,
  });
}

export function listIntegrationSummaries(
  signal?: AbortSignal,
): Promise<ListIntegrationSummariesResponse> {
  return apiRequest<ListIntegrationSummariesResponse>(
    "/v1/integrations/summaries",
    {
      method: "GET",
      signal,
    },
  );
}

export function getIntegration(
  integrationId: string,
  signal?: AbortSignal,
): Promise<Integration> {
  return apiRequest<Integration>(
    `/v1/integrations/${encodeURIComponent(integrationId)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function createIntegration(
  payload: CreateIntegrationRequest,
): Promise<Integration> {
  return apiRequest<Integration>("/v1/integrations", {
    method: "POST",
    body: payload,
  });
}

export function updateIntegration(
  integrationId: string,
  payload: UpdateIntegrationRequest,
): Promise<Integration> {
  return apiRequest<Integration>(
    `/v1/integrations/${encodeURIComponent(integrationId)}`,
    {
      method: "PATCH",
      body: payload,
    },
  );
}

export function deactivateIntegration(integrationId: string): Promise<void> {
  return apiRequest(`/v1/integrations/${encodeURIComponent(integrationId)}`, {
    method: "DELETE",
    parseAs: "void",
  });
}

export function syncIntegrationOrders(
  integrationId: string,
): Promise<SyncIntegrationResponse> {
  return apiRequest<SyncIntegrationResponse>(
    `/v1/integrations/${encodeURIComponent(integrationId)}/sync`,
    {
      method: "POST",
    },
  );
}

export function listIntegrationOrderSyncRuns(
  integrationId: string,
  signal?: AbortSignal,
): Promise<ListOrderSyncRunsResponse> {
  return apiRequest<ListOrderSyncRunsResponse>(
    `/v1/integrations/${encodeURIComponent(integrationId)}/sync`,
    {
      method: "GET",
      signal,
    },
  );
}

export function getIntegrationSyncStatus(
  integrationId: string,
  syncRunId: string,
  signal?: AbortSignal,
): Promise<SyncIntegrationStatusResponse> {
  return apiRequest<SyncIntegrationStatusResponse>(
    `/v1/integrations/${encodeURIComponent(integrationId)}/sync/${encodeURIComponent(syncRunId)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export function getProviderOAuthConfig(
  provider: string,
  signal?: AbortSignal,
): Promise<OAuthConfigResponse> {
  return apiRequest<OAuthConfigResponse>(
    `/v1/integrations/providers/${encodeURIComponent(provider)}/oauth/config`,
    {
      method: "GET",
      signal,
    },
  );
}

export function startProviderOAuth(
  provider: string,
  payload: OAuthStartRequest,
): Promise<OAuthStartResponse> {
  return apiRequest<OAuthStartResponse>(
    `/v1/integrations/providers/${encodeURIComponent(provider)}/oauth/start`,
    {
      method: "POST",
      body: payload,
    },
  );
}

export function exchangeProviderOAuth(
  provider: string,
  payload: OAuthExchangeRequest,
): Promise<OAuthExchangeResponse> {
  return apiRequest<OAuthExchangeResponse>(
    `/v1/integrations/providers/${encodeURIComponent(provider)}/oauth/exchange`,
    {
      method: "POST",
      body: payload,
    },
  );
}
