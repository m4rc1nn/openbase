import type {
  CreateApiKeyRequest,
  CreateApiKeyResponse,
  ListApiKeysResponse,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function listApiKeys(
  signal?: AbortSignal,
): Promise<ListApiKeysResponse> {
  return apiRequest<ListApiKeysResponse>("/v1/api-keys", {
    method: "GET",
    signal,
  });
}

export function createApiKey(
  payload: CreateApiKeyRequest,
): Promise<CreateApiKeyResponse> {
  return apiRequest<CreateApiKeyResponse>("/v1/api-keys", {
    method: "POST",
    body: payload,
  });
}

export function revokeApiKey(apiKeyId: string): Promise<void> {
  return apiRequest(`/v1/api-keys/${encodeURIComponent(apiKeyId)}`, {
    method: "DELETE",
    parseAs: "void",
  });
}
