import {
  PROBLEM_TYPES,
  resolveProblemType,
  type AuthSessionApiResponse,
  type AuthUserResponse,
} from "@openbase/contracts";
import { getBffConfig, type BffConfig } from "./config";
import {
  buildClearSessionCookieHeader,
  buildSessionSetCookieHeader,
  isRequestSecure,
  readSessionCookie,
} from "./cookies";
import { validateCsrfRequest } from "./csrf";
import { createProblemResponse, resolveCorrelationId } from "./problem";

export interface AuthBffOptions {
  readonly config?: BffConfig;
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchImpl?: typeof fetch;
}

const MAX_AUTH_BODY_BYTES = 64 * 1024;

async function readBoundedAuthBody(
  request: Request,
  correlationId: string,
): Promise<{ ok: true; body: string } | { ok: false; response: Response }> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > MAX_AUTH_BODY_BYTES) {
      return {
        ok: false,
        response: createProblemResponse({
          status: 413,
          type: resolveProblemType("payload-too-large"),
          title: "Payload Too Large",
          detail: `Request body exceeds maximum allowed size of ${MAX_AUTH_BODY_BYTES} bytes.`,
          correlationId,
        }),
      };
    }
  }
  const rawBuffer = await request.arrayBuffer();
  if (rawBuffer.byteLength > MAX_AUTH_BODY_BYTES) {
    return {
      ok: false,
      response: createProblemResponse({
        status: 413,
        type: resolveProblemType("payload-too-large"),
        title: "Payload Too Large",
        detail: `Request body exceeds maximum allowed size of ${MAX_AUTH_BODY_BYTES} bytes.`,
        correlationId,
      }),
    };
  }
  return { ok: true, body: new TextDecoder().decode(rawBuffer) };
}

function createJsonResponse(
  body: unknown,
  status: number,
  correlationId: string,
  setCookie?: string,
): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "x-request-id": correlationId,
    "cache-control": "no-store",
  });
  if (setCookie) {
    headers.set("set-cookie", setCookie);
  }
  return new Response(JSON.stringify(body), {
    status,
    headers,
  });
}

function buildUpstreamHeaders(
  request: Request,
  correlationId: string,
  sessionToken?: string,
  includeJsonContentType = false,
): Headers {
  const headers = new Headers({
    accept: "application/json",
    "x-request-id": correlationId,
  });

  if (includeJsonContentType) {
    headers.set("content-type", "application/json");
  }
  if (sessionToken) {
    headers.set("x-openbase-session", sessionToken);
  }
  const userAgent = request.headers.get("user-agent")?.trim();
  if (userAgent) {
    headers.set("user-agent", userAgent);
  }
  const forwardedFor = request.headers.get("x-forwarded-for")?.trim();
  if (forwardedFor) {
    headers.set("x-forwarded-for", forwardedFor);
  }

  return headers;
}

async function forwardUpstreamError(
  upstreamResponse: Response,
  correlationId: string,
): Promise<Response> {
  const contentType =
    upstreamResponse.headers.get("content-type") ??
    "application/problem+json; charset=utf-8";
  const text = await upstreamResponse.text();
  return new Response(text, {
    status: upstreamResponse.status,
    headers: {
      "content-type": contentType,
      "x-request-id":
        upstreamResponse.headers.get("x-request-id") ?? correlationId,
      "cache-control": "no-store",
    },
  });
}

function isAuthSessionResponse(
  value: unknown,
): value is AuthSessionApiResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "sessionToken" in value &&
    typeof value.sessionToken === "string" &&
    "expiresAt" in value &&
    typeof value.expiresAt === "string" &&
    "user" in value &&
    typeof value.user === "object" &&
    value.user !== null
  );
}

async function handleSessionIssuingPost(
  request: Request,
  upstreamPath: "/api/v1/setup/complete" | "/api/v1/auth/login",
  options: AuthBffOptions = {},
): Promise<Response> {
  const correlationId = resolveCorrelationId(request);
  const csrf = validateCsrfRequest(request);
  if (!csrf.ok) {
    return createProblemResponse({
      status: 403,
      type: resolveProblemType("csrf-validation-failed"),
      title: "Forbidden",
      detail: csrf.reason ?? "Cross-site request blocked.",
      correlationId,
    });
  }

  const config = options.config ?? getBffConfig(options.env);
  const fetchImpl = options.fetchImpl ?? fetch;
  const bodyResult = await readBoundedAuthBody(request, correlationId);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const rawBody = bodyResult.body;

  let upstreamRes: Response;
  try {
    upstreamRes = await fetchImpl(`${config.apiBaseUrl}${upstreamPath}`, {
      method: "POST",
      headers: buildUpstreamHeaders(request, correlationId, undefined, true),
      body: rawBody,
      cache: "no-store",
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch {
    return createProblemResponse({
      status: 502,
      type: PROBLEM_TYPES.BAD_GATEWAY,
      title: "Upstream API unavailable",
      detail: "Unable to reach the OpenBase API server.",
      correlationId,
    });
  }

  if (!upstreamRes.ok) {
    return forwardUpstreamError(upstreamRes, correlationId);
  }

  const parsed: unknown = await upstreamRes.json();
  if (!isAuthSessionResponse(parsed)) {
    return createProblemResponse({
      status: 502,
      type: PROBLEM_TYPES.BAD_GATEWAY,
      title: "Invalid authentication response",
      detail: "Unexpected authentication payload from OpenBase API.",
      correlationId,
    });
  }

  const secure = isRequestSecure(request, config.cookieSecure);
  const setCookie = buildSessionSetCookieHeader({
    name: config.sessionCookieName,
    value: parsed.sessionToken,
    expiresAtIso: parsed.expiresAt,
    secure,
  });

  const safeResponse: AuthUserResponse = { user: parsed.user };
  return createJsonResponse(
    safeResponse,
    upstreamRes.status,
    upstreamRes.headers.get("x-request-id") ?? correlationId,
    setCookie,
  );
}

export function handleSetupComplete(
  request: Request,
  options: AuthBffOptions = {},
): Promise<Response> {
  return handleSessionIssuingPost(request, "/api/v1/setup/complete", options);
}

export function handleLogin(
  request: Request,
  options: AuthBffOptions = {},
): Promise<Response> {
  return handleSessionIssuingPost(request, "/api/v1/auth/login", options);
}

async function handleLogoutEndpoint(
  request: Request,
  upstreamPath: "/api/v1/auth/logout" | "/api/v1/auth/logout-all",
  options: AuthBffOptions = {},
): Promise<Response> {
  const correlationId = resolveCorrelationId(request);
  const csrf = validateCsrfRequest(request);
  if (!csrf.ok) {
    return createProblemResponse({
      status: 403,
      type: resolveProblemType("csrf-validation-failed"),
      title: "Forbidden",
      detail: csrf.reason ?? "Cross-site request blocked.",
      correlationId,
    });
  }

  const config = options.config ?? getBffConfig(options.env);
  const fetchImpl = options.fetchImpl ?? fetch;
  const sessionToken = readSessionCookie(request, config.sessionCookieName);

  if (sessionToken) {
    try {
      await fetchImpl(`${config.apiBaseUrl}${upstreamPath}`, {
        method: "POST",
        headers: buildUpstreamHeaders(request, correlationId, sessionToken),
        cache: "no-store",
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch {
      // Clear browser session cookie regardless of upstream connectivity
    }
  }

  const clearCookie = buildClearSessionCookieHeader({
    name: config.sessionCookieName,
    secure: isRequestSecure(request, config.cookieSecure),
  });

  return createJsonResponse({ ok: true }, 200, correlationId, clearCookie);
}

export function handleLogout(
  request: Request,
  options: AuthBffOptions = {},
): Promise<Response> {
  return handleLogoutEndpoint(request, "/api/v1/auth/logout", options);
}

export function handleLogoutAll(
  request: Request,
  options: AuthBffOptions = {},
): Promise<Response> {
  return handleLogoutEndpoint(request, "/api/v1/auth/logout-all", options);
}

export async function handleChangePassword(
  request: Request,
  options: AuthBffOptions = {},
): Promise<Response> {
  const correlationId = resolveCorrelationId(request);
  const csrf = validateCsrfRequest(request);
  if (!csrf.ok) {
    return createProblemResponse({
      status: 403,
      type: resolveProblemType("csrf-validation-failed"),
      title: "Forbidden",
      detail: csrf.reason ?? "Cross-site request blocked.",
      correlationId,
    });
  }

  const config = options.config ?? getBffConfig(options.env);
  const fetchImpl = options.fetchImpl ?? fetch;
  const sessionToken = readSessionCookie(request, config.sessionCookieName);
  const bodyResult = await readBoundedAuthBody(request, correlationId);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const rawBody = bodyResult.body;

  let upstreamRes: Response;
  try {
    upstreamRes = await fetchImpl(`${config.apiBaseUrl}/api/v1/auth/password`, {
      method: "POST",
      headers: buildUpstreamHeaders(request, correlationId, sessionToken, true),
      body: rawBody,
      cache: "no-store",
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch {
    return createProblemResponse({
      status: 502,
      type: PROBLEM_TYPES.BAD_GATEWAY,
      title: "Upstream API unavailable",
      detail: "Unable to reach the OpenBase API server.",
      correlationId,
    });
  }

  if (!upstreamRes.ok) {
    return forwardUpstreamError(upstreamRes, correlationId);
  }

  const text = await upstreamRes.text();
  return new Response(text, {
    status: upstreamRes.status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-request-id": upstreamRes.headers.get("x-request-id") ?? correlationId,
      "cache-control": "no-store",
    },
  });
}

export async function handleResetPassword(
  request: Request,
  options: AuthBffOptions = {},
): Promise<Response> {
  const correlationId = resolveCorrelationId(request);
  const csrf = validateCsrfRequest(request);
  if (!csrf.ok) {
    return createProblemResponse({
      status: 403,
      type: resolveProblemType("csrf-validation-failed"),
      title: "Forbidden",
      detail: csrf.reason ?? "Cross-site request blocked.",
      correlationId,
    });
  }

  const config = options.config ?? getBffConfig(options.env);
  const fetchImpl = options.fetchImpl ?? fetch;
  const bodyResult = await readBoundedAuthBody(request, correlationId);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const rawBody = bodyResult.body;

  let upstreamRes: Response;
  try {
    upstreamRes = await fetchImpl(
      `${config.apiBaseUrl}/api/v1/auth/reset-password`,
      {
        method: "POST",
        headers: buildUpstreamHeaders(request, correlationId, undefined, true),
        body: rawBody,
        cache: "no-store",
        signal: AbortSignal.timeout(config.timeoutMs),
      },
    );
  } catch {
    return createProblemResponse({
      status: 502,
      type: PROBLEM_TYPES.BAD_GATEWAY,
      title: "Upstream API unavailable",
      detail: "Unable to reach the OpenBase API server.",
      correlationId,
    });
  }

  if (!upstreamRes.ok) {
    return forwardUpstreamError(upstreamRes, correlationId);
  }

  const text = await upstreamRes.text();
  return new Response(text, {
    status: upstreamRes.status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-request-id": upstreamRes.headers.get("x-request-id") ?? correlationId,
      "cache-control": "no-store",
    },
  });
}
