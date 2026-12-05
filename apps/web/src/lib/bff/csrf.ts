const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function resolveExpectedHost(request: Request): string | undefined {
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  if (forwardedHost) {
    return forwardedHost.toLowerCase();
  }

  const hostHeader = request.headers.get("host")?.trim();
  if (hostHeader) {
    return hostHeader.toLowerCase();
  }

  try {
    return new URL(request.url).host.toLowerCase();
  } catch {
    return undefined;
  }
}

function extractOriginHost(rawHeader: string): string | undefined {
  try {
    return new URL(rawHeader).host.toLowerCase();
  } catch {
    return undefined;
  }
}

export interface CsrfValidationResult {
  readonly ok: boolean;
  readonly reason?: string;
}

export function validateCsrfRequest(request: Request): CsrfValidationResult {
  const method = request.method.toUpperCase();
  if (!MUTATING_METHODS.has(method)) {
    return { ok: true };
  }

  const secFetchSite = request.headers
    .get("sec-fetch-site")
    ?.trim()
    .toLowerCase();
  if (secFetchSite && secFetchSite === "cross-site") {
    return {
      ok: false,
      reason: "Cross-site state-changing requests are not permitted.",
    };
  }

  const expectedHost = resolveExpectedHost(request);
  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader) {
    const originHost = extractOriginHost(originHeader);
    if (!originHost || !expectedHost || originHost !== expectedHost) {
      return {
        ok: false,
        reason: "Request Origin header does not match application host.",
      };
    }
    return { ok: true };
  }

  const refererHeader = request.headers.get("referer")?.trim();
  if (refererHeader) {
    const refererHost = extractOriginHost(refererHeader);
    if (!refererHost || !expectedHost || refererHost !== expectedHost) {
      return {
        ok: false,
        reason: "Request Referer header does not match application host.",
      };
    }
    return { ok: true };
  }

  if (secFetchSite === "same-origin" || secFetchSite === "none") {
    return { ok: true };
  }

  return {
    ok: false,
    reason: "Missing Origin header on state-changing request.",
  };
}
