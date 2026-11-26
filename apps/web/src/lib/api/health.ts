import {
  resolveProblemType,
  type HealthCheckDetail,
  type HealthCheckStatus,
  type HealthLiveResponse,
  type HealthReadyResponse,
} from "@openbase/contracts";
import { API_PROXY_BASE, apiRequest } from "./client";
import { ApiProblemError, isAbortError, isRecord } from "./errors";

export type {
  HealthCheckDetail,
  HealthCheckStatus,
  HealthLiveResponse,
  HealthReadyResponse,
};

function isHealthReadyResponse(value: unknown): value is HealthReadyResponse {
  if (!isRecord(value)) {
    return false;
  }
  const status = value["status"];
  const checks = value["checks"];
  return (
    (status === "ready" || status === "degraded" || status === "unavailable") &&
    isRecord(checks) &&
    isRecord(checks["database"]) &&
    isRecord(checks["temporal"]) &&
    typeof value["timestamp"] === "string"
  );
}

export function getHealthLive(
  signal?: AbortSignal,
): Promise<HealthLiveResponse> {
  return apiRequest<HealthLiveResponse>("/health/live", {
    method: "GET",
    signal,
    timeoutMs: 10_000,
  });
}

/**
 * Fetches `/health/ready` via the BFF proxy.
 * Fastify returns HTTP 503 with a structured readiness payload when PostgreSQL is unavailable;
 * this function parses both 200 and 503 JSON readiness bodies so the operator console
 * can render exact per-service status details.
 */
export async function getHealthReady(
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<HealthReadyResponse> {
  let response: Response;
  try {
    response = await fetchImpl(`${API_PROXY_BASE}/health/ready`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      throw error;
    }
    throw new ApiProblemError({
      status: 0,
      type: resolveProblemType("network-error"),
      title: "Network error",
      detail:
        error instanceof Error
          ? error.message
          : "Unable to reach the OpenBase readiness endpoint.",
      isNetworkError: true,
    });
  }

  const text = await response.text();
  if (text.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (isHealthReadyResponse(parsed)) {
        return parsed;
      }
    } catch {
      // Fall through to structured API error below.
    }
  }

  throw new ApiProblemError({
    status: response.status,
    type: resolveProblemType("readiness-check-failed"),
    title: response.statusText || "Readiness check failed",
    detail:
      "The OpenBase API readiness endpoint returned an unexpected response.",
    correlationId: response.headers.get("x-request-id") ?? undefined,
  });
}
