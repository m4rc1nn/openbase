export function parseCookieHeader(
  cookieHeader: string | null,
  cookieName: string,
): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }

  for (const segment of cookieHeader.split(";")) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = trimmed.slice(0, eqIndex).trim();
    if (name !== cookieName) continue;
    const rawValue = trimmed.slice(eqIndex + 1).trim();
    if (!rawValue) return undefined;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }

  return undefined;
}

export function readSessionCookie(
  request: Request,
  cookieName: string,
): string | undefined {
  return parseCookieHeader(request.headers.get("cookie"), cookieName);
}

export function isRequestSecure(
  request: Request,
  defaultSecure: boolean,
): boolean {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https") {
    return true;
  }
  try {
    const url = new URL(request.url);
    if (url.protocol === "https:") {
      return true;
    }
  } catch {
    // Fall back to defaultSecure
  }
  return defaultSecure;
}

export function buildSessionSetCookieHeader(params: {
  readonly name: string;
  readonly value: string;
  readonly expiresAtIso?: string;
  readonly secure: boolean;
}): string {
  const attributes = [
    `${params.name}=${encodeURIComponent(params.value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
  ];

  if (params.expiresAtIso) {
    const expiresMs = Date.parse(params.expiresAtIso);
    if (Number.isFinite(expiresMs)) {
      const maxAge = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
      attributes.push(`Max-Age=${maxAge}`);
      attributes.push(`Expires=${new Date(expiresMs).toUTCString()}`);
    }
  }

  if (params.secure) {
    attributes.push("Secure");
  }

  return attributes.join("; ");
}

export function buildClearSessionCookieHeader(params: {
  readonly name: string;
  readonly secure: boolean;
}): string {
  const attributes = [
    `${params.name}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ];

  if (params.secure) {
    attributes.push("Secure");
  }

  return attributes.join("; ");
}
