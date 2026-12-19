import { UnprocessableEntityError } from "../../lib/errors/domain-errors";

function isPrivateOrReservedHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal") ||
    !normalized.includes(".") ||
    normalized === "0.0.0.0" ||
    normalized === "::" ||
    normalized === "::1" ||
    normalized.startsWith("::ffff:")
  ) {
    return true;
  }

  // IPv6 unique-local (fc00::/7) and link-local (fe80::/10)
  if (
    /^(fc|fd)[0-9a-f]{2}:/i.test(normalized) ||
    /^fe[89ab][0-9a-f]:/i.test(normalized)
  ) {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(
    normalized,
  );
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }

  return false;
}

export function assertSafeIntegrationBaseUrl(
  baseUrl: unknown,
  isProduction: boolean = process.env.NODE_ENV === "production",
): void {
  if (baseUrl === undefined || baseUrl === null) {
    return;
  }
  if (typeof baseUrl !== "string") {
    throw new UnprocessableEntityError("Invalid baseUrl: expected a string.");
  }

  const trimmed = baseUrl.trim();
  if (trimmed.length === 0) {
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnprocessableEntityError(
      "Invalid baseUrl: must be a well-formed HTTP(S) URL.",
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new UnprocessableEntityError(
      "Invalid baseUrl: only HTTP(S) protocols are allowed.",
    );
  }

  if (parsed.username || parsed.password) {
    throw new UnprocessableEntityError(
      "Invalid baseUrl: embedded credentials are not allowed.",
    );
  }

  if (isProduction) {
    if (parsed.protocol !== "https:") {
      throw new UnprocessableEntityError(
        "Invalid baseUrl: HTTPS is required in production.",
      );
    }
    if (isPrivateOrReservedHost(parsed.hostname)) {
      throw new UnprocessableEntityError(
        "Invalid baseUrl: private, loopback, or link-local hosts are not allowed in production.",
      );
    }
  }
}
