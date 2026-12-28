import { PROBLEM_TYPES, resolveProblemType } from "@openbase/contracts";
import { ApiProblemError, isAbortError, parseApiErrorResponse } from "./errors";

export const API_PROXY_BASE = "/api/proxy";

export type ApiQueryValue = string | number | boolean | undefined | null;

export interface ApiRequestOptions {
  readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
  readonly query?: Record<string, ApiQueryValue>;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

function buildProxyUrl(
  path: string,
  query?: Record<string, ApiQueryValue>,
): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const basePath = `${API_PROXY_BASE}${normalizedPath}`;

  if (!query) {
    return basePath;
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") {
      continue;
    }
    params.set(key, String(value));
  }

  const queryString = params.toString();
  return queryString.length > 0 ? `${basePath}?${queryString}` : basePath;
}

function createRequestSignal(
  callerSignal?: AbortSignal,
  timeoutMs?: number,
): {
  signal: AbortSignal | undefined;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  if (!timeoutMs || timeoutMs <= 0) {
    return {
      signal: callerSignal,
      didTimeout: () => false,
      cleanup: () => {},
    };
  }

  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeoutMs);

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener("abort", onCallerAbort);
      }
    },
  };
}

export async function apiRequest(
  path: string,
  options: ApiRequestOptions & { readonly parseAs: "void" },
): Promise<void>;
export async function apiRequest<T>(
  path: string,
  options?: ApiRequestOptions & { readonly parseAs?: "json" },
): Promise<T>;
export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions & { readonly parseAs?: "json" | "void" } = {},
): Promise<T | void> {
  const method = options.method ?? "GET";
  const url = buildProxyUrl(path, options.query);
  const headers = new Headers(options.headers);

  if (!headers.has("accept")) {
    headers.set("accept", "application/json");
  }

  if (options.idempotencyKey) {
    headers.set("idempotency-key", options.idempotencyKey);
  }

  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    serializedBody = JSON.stringify(options.body);
  }

  const { signal, didTimeout, cleanup } = createRequestSignal(
    options.signal,
    options.timeoutMs,
  );
  const fetchImpl = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method,
      headers,
      body: serializedBody,
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (didTimeout()) {
      throw new ApiProblemError({
        status: 504,
        type: PROBLEM_TYPES.GATEWAY_TIMEOUT,
        title: "Request timeout",
        detail: "The request timed out before receiving a response.",
        isTimeout: true,
      });
    }

    if (options.signal?.aborted || isAbortError(error)) {
      throw error;
    }

    throw new ApiProblemError({
      status: 0,
      type: resolveProblemType("network-error"),
      title: "Network error",
      detail:
        error instanceof Error
          ? error.message
          : "Unable to communicate with the OpenBase server.",
      isNetworkError: true,
    });
  } finally {
    cleanup();
  }

  if (!response.ok) {
    throw await parseApiErrorResponse(response);
  }

  if (options.parseAs === "void" || response.status === 204) {
    return undefined;
  }

  const text = await response.text();
  if (text.trim().length === 0) {
    throw new ApiProblemError({
      status: response.status,
      type: resolveProblemType("invalid-json-response"),
      title: "Invalid JSON response",
      detail: "The server returned an empty body for a JSON endpoint.",
      correlationId: response.headers.get("x-request-id") ?? undefined,
    });
  }

  try {
    const parsed: T = JSON.parse(text);
    return parsed;
  } catch {
    throw new ApiProblemError({
      status: response.status,
      type: resolveProblemType("invalid-json-response"),
      title: "Invalid JSON response",
      detail: "The server returned a non-JSON payload for a JSON endpoint.",
      correlationId: response.headers.get("x-request-id") ?? undefined,
    });
  }
}
