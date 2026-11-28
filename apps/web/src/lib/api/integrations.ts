import type {
  CreateIntegrationRequest,
  Integration,
  ListIntegrationsResponse,
  SyncIntegrationResponse,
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
