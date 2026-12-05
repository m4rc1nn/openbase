import type {
  AllegroOAuthConfigResponse,
  AllegroOAuthExchangeRequest,
  AllegroOAuthExchangeResponse,
  AllegroOAuthStartRequest,
  AllegroOAuthStartResponse,
  CreateIntegrationRequest,
  Integration,
  ListIntegrationSummariesResponse,
  ListIntegrationsResponse,
  ListOrderSyncRunsResponse,
  SyncIntegrationResponse,
  SyncIntegrationStatusResponse,
  UpdateIntegrationRequest,
} from "@openbase/contracts";
import { apiRequest } from "./client";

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

export function getAllegroOAuthConfig(
  signal?: AbortSignal,
): Promise<AllegroOAuthConfigResponse> {
  return apiRequest<AllegroOAuthConfigResponse>(
    "/v1/integrations/allegro/oauth/config",
    {
      method: "GET",
      signal,
    },
  );
}

export function startAllegroOAuth(
  payload: AllegroOAuthStartRequest,
): Promise<AllegroOAuthStartResponse> {
  return apiRequest<AllegroOAuthStartResponse>(
    "/v1/integrations/allegro/oauth/start",
    {
      method: "POST",
      body: payload,
    },
  );
}

export function exchangeAllegroOAuth(
  payload: AllegroOAuthExchangeRequest,
): Promise<AllegroOAuthExchangeResponse> {
  return apiRequest<AllegroOAuthExchangeResponse>(
    "/v1/integrations/allegro/oauth/exchange",
    {
      method: "POST",
      body: payload,
    },
  );
}
