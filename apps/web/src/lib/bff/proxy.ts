import { PROBLEM_TYPES, resolveProblemType } from "@openbase/contracts";
import { getBffConfig, type BffConfig } from "./config";
import { readSessionCookie } from "./cookies";
import { validateCsrfRequest } from "./csrf";
import { createProblemResponse, resolveCorrelationId } from "./problem";

interface AllowedRouteRule {
  readonly pattern: RegExp;
  readonly methods: readonly string[];
  readonly upstreamPrefix: "/health" | "/api";
}

const SEGMENT_PATTERN = /^[a-zA-Z0-9._-]+$/;

const ALLOWED_ROUTE_RULES: readonly AllowedRouteRule[] = [
  {
    pattern: /^health\/live$/,
    methods: ["GET"],
    upstreamPrefix: "/health",
  },
  {
    pattern: /^health\/ready$/,
    methods: ["GET"],
    upstreamPrefix: "/health",
  },
  {
    pattern: /^v1\/users$/,
    methods: ["GET", "POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/users\/[^/]+$/,
    methods: ["PATCH"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/users\/[^/]+\/reset-password$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/orders\/manual$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/(choices|counts\/[a-f0-9-]+)$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/counts$/,
    methods: ["GET", "POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/orders$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/orders\/batch-status$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/orders\/[^/]+$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/orders\/[^/]+\/status$/,
    methods: ["PATCH"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/allegro\/oauth\/config$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/allegro\/oauth\/start$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/allegro\/oauth\/exchange$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations$/,
    methods: ["GET", "POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/summaries$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/[^/]+$/,
    methods: ["GET", "PATCH", "DELETE"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/[^/]+\/sync$/,
    methods: ["GET", "POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/[^/]+\/sync\/[^/]+$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/[^/]+\/import-offers$/,
    methods: ["GET", "POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/[^/]+\/import-offers\/[^/]+$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/[^/]+\/marketplace-offers\/sync$/,
    methods: ["GET", "POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/integrations\/[^/]+\/marketplace-offers\/sync\/[^/]+$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/marketplace-offers$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/marketplace-offers\/auto-pair$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/marketplace-offers\/bulk-pair$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/marketplace-offers\/bulk-unpair$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/marketplace-offers\/bulk-edit\/preview$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/marketplace-offers\/bulk-edit$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/marketplace-offers\/[^/]+$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/marketplace-offers\/[^/]+\/pair$/,
    methods: ["POST", "DELETE"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/shipments$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/shipments\/labels\/batch$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/shipments\/dispatches\/[^/]+$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/shipments\/[^/]+\/label$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/shipments\/[^/]+\/tracking$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/orders\/[^/]+\/wza\/delivery-proposals$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/shipments\/[^/]+\/cancel$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/shipments\/wza\/protocol$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/shipments\/wza\/pickup-proposals$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/shipments\/wza\/pickups$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/reservations$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/lots\/[^/]+$/,
    methods: ["PATCH"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/deliveries$/,
    methods: ["GET", "POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/deliveries\/suppliers$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/deliveries\/prefill$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/deliveries\/[^/]+$/,
    methods: ["GET", "PATCH", "DELETE"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/delivery-orders$/,
    methods: ["GET", "POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/delivery-orders\/[^/]+\/receive$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/products$/,
    methods: ["GET", "POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/products\/bulk-status$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/products\/bulk-edit\/preview$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/products\/bulk-edit$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/products\/[^/]+\/duplicate$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/products\/[^/]+$/,
    methods: ["GET", "PATCH", "DELETE"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/products\/[^/]+\/variants$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/products\/[^/]+\/variants\/[^/]+$/,
    methods: ["PATCH", "DELETE"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/variants\/[^/]+\/listings$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/variants\/[^/]+\/listings\/[^/]+$/,
    methods: ["PATCH", "DELETE"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/variants\/[^/]+\/bundle-components$/,
    methods: ["PATCH"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/bundles\/from-offer$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/bundles\/bulk-edit\/preview$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/bundles\/bulk-edit$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/bulk-edit\/selections$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/bulk-edit\/selections\/[^/]+$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/levels$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/adjustments$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/adjustments\/bulk$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/movements$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/lots$/,
    methods: ["GET"],
    upstreamPrefix: "/api",
  },
  {
    pattern: /^v1\/inventory\/sync$/,
    methods: ["POST"],
    upstreamPrefix: "/api",
  },
];

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "content-type",
  "idempotency-key",
  "authorization",
  "x-api-key",
] as const;

const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "content-disposition",
  "content-length",
  "x-content-type-options",
  "cache-control",
  "etag",
  "retry-after",
  "x-openbase-labels-count",
  "x-openbase-labels-skipped",
] as const;

const MAX_PROXY_BODY_BYTES = 2 * 1024 * 1024;

export interface ProxyHandlerOptions {
  readonly config?: BffConfig;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchImpl?: typeof fetch;
}

function hasUnsafeSegment(segments: readonly string[]): boolean {
  if (segments.length === 0) {
    return true;
  }

  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === "." ||
      segment === ".." ||
      segment.includes("..") ||
      segment.includes("/") ||
      segment.includes("\\") ||
      !SEGMENT_PATTERN.test(segment)
    ) {
      return true;
    }
  }

  return false;
}

function buildUpstreamPath(
  normalizedPath: string,
  rule: AllowedRouteRule,
): string {
  if (rule.upstreamPrefix === "/health") {
    return `/${normalizedPath}`;
  }
  return `/api/${normalizedPath}`;
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) {
    return false;
  }
  const name = error.name;
  return name === "TimeoutError" || name === "AbortError";
}

export async function handleProxyRequest(
  request: Request,
  pathSegments: readonly string[],
  options: ProxyHandlerOptions = {},
): Promise<Response> {
  const correlationId = resolveCorrelationId(request);

  if (hasUnsafeSegment(pathSegments)) {
    return createProblemResponse({
      status: 400,
      type: resolveProblemType("invalid-proxy-path"),
      title: "Invalid proxy path",
      detail: "The requested proxy path contains invalid or unsafe segments.",
      correlationId,
    });
  }

  const normalizedPath = pathSegments.join("/");
  const matchedRule = ALLOWED_ROUTE_RULES.find((rule) =>
    rule.pattern.test(normalizedPath),
  );

  if (!matchedRule) {
    return createProblemResponse({
      status: 403,
      type: resolveProblemType("proxy-path-not-allowed"),
      title: "Proxy path not allowed",
      detail: `The path "${normalizedPath}" is not permitted by the OpenBase BFF proxy.`,
      correlationId,
    });
  }

  const method = request.method.toUpperCase();
  if (!matchedRule.methods.includes(method)) {
    return createProblemResponse({
      status: 405,
      type: PROBLEM_TYPES.METHOD_NOT_ALLOWED,
      title: "Method not allowed",
      detail: `HTTP method ${method} is not allowed for "${normalizedPath}".`,
      correlationId,
      extraHeaders: {
        allow: matchedRule.methods.join(", "),
      },
    });
  }

  let config: BffConfig;
  try {
    config = options.config ?? getBffConfig(options.env);
  } catch (error) {
    return createProblemResponse({
      status: 500,
      type: resolveProblemType("bff-misconfigured"),
      title: "BFF proxy configuration error",
      detail:
        error instanceof Error
          ? error.message
          : "Unable to resolve OpenBase API upstream configuration.",
      correlationId,
    });
  }

  const incomingUrl = new URL(request.url);
  const upstreamPath = buildUpstreamPath(normalizedPath, matchedRule);
  const upstreamUrl = new URL(
    `${config.apiBaseUrl}${upstreamPath}${incomingUrl.search}`,
  );

  const upstreamHeaders = new Headers();
  for (const headerName of FORWARDED_REQUEST_HEADERS) {
    const headerValue = request.headers.get(headerName);
    if (headerValue !== null) {
      upstreamHeaders.set(headerName, headerValue);
    }
  }
  upstreamHeaders.set("x-request-id", correlationId);

  const hasExplicitAuth =
    upstreamHeaders.has("authorization") || upstreamHeaders.has("x-api-key");
  const sessionToken = readSessionCookie(request, config.sessionCookieName);

  if (sessionToken && !hasExplicitAuth) {
    const csrfResult = validateCsrfRequest(request);
    if (!csrfResult.ok) {
      return createProblemResponse({
        status: 403,
        type: resolveProblemType("csrf-validation-failed"),
        title: "Forbidden",
        detail: csrfResult.reason ?? "Cross-site request blocked.",
        correlationId,
      });
    }
    upstreamHeaders.set("x-openbase-session", sessionToken);
  }

  const forwardedFor = request.headers.get("x-forwarded-for")?.trim();
  if (forwardedFor) {
    upstreamHeaders.set("x-forwarded-for", forwardedFor);
  }

  const maxBytes =
    normalizedPath === "v1/inventory/counts" ? 16000000 : MAX_PROXY_BODY_BYTES;
  let bodyBuffer: ArrayBuffer | undefined;
  if (method !== "GET" && method !== "HEAD" && method !== "DELETE") {
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
        return createProblemResponse({
          status: 413,
          type: resolveProblemType("payload-too-large"),
          title: "Payload Too Large",
          detail: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
          correlationId,
        });
      }
    }
    const rawBody = await request.arrayBuffer();
    if (rawBody.byteLength > maxBytes) {
      return createProblemResponse({
        status: 413,
        type: resolveProblemType("payload-too-large"),
        title: "Payload Too Large",
        detail: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
        correlationId,
      });
    }
    if (rawBody.byteLength > 0) {
      bodyBuffer = rawBody;
    }
  }

  const timeoutSignal = AbortSignal.timeout(config.timeoutMs);
  const combinedSignal =
    typeof AbortSignal.any === "function"
      ? AbortSignal.any([request.signal, timeoutSignal])
      : timeoutSignal;

  const fetchImpl = options.fetchImpl ?? fetch;
  let upstreamResponse: Response;

  try {
    upstreamResponse = await fetchImpl(upstreamUrl.toString(), {
      method,
      headers: upstreamHeaders,
      body: bodyBuffer,
      redirect: "manual",
      cache: "no-store",
      signal: combinedSignal,
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      return createProblemResponse({
        status: 504,
        type: PROBLEM_TYPES.GATEWAY_TIMEOUT,
        title: "Upstream API timeout",
        detail: "The OpenBase API did not respond before the timeout elapsed.",
        correlationId,
      });
    }

    return createProblemResponse({
      status: 502,
      type: PROBLEM_TYPES.BAD_GATEWAY,
      title: "Upstream API unavailable",
      detail: "Unable to reach the OpenBase API server.",
      correlationId,
    });
  }

  const responseHeaders = new Headers();
  for (const headerName of FORWARDED_RESPONSE_HEADERS) {
    const headerValue = upstreamResponse.headers.get(headerName);
    if (headerValue !== null) {
      responseHeaders.set(headerName, headerValue);
    }
  }

  const upstreamRequestId = upstreamResponse.headers.get("x-request-id");
  responseHeaders.set("x-request-id", upstreamRequestId ?? correlationId);

  if (upstreamResponse.status === 204) {
    return new Response(null, {
      status: 204,
      headers: responseHeaders,
    });
  }

  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    headers: responseHeaders,
  });
}
