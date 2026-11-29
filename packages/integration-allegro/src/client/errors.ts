import { isRecord } from "@openbase/integrations-core";

/**
 * Thrown when Allegro rejects the request with HTTP 401 (expired or invalid access token).
 */
export class AllegroAuthenticationError extends Error {
  readonly status = 401;
  readonly operation: string;

  constructor(operation: string, detail?: string) {
    super(
      detail
        ? `Allegro authentication failed during ${operation} (HTTP 401): ${detail}`
        : `Allegro authentication failed during ${operation} (HTTP 401).`,
    );
    this.name = "AllegroAuthenticationError";
    this.operation = operation;
  }
}

/**
 * Thrown when Allegro rejects the request with HTTP 403 (valid token, insufficient scopes or forbidden resource).
 */
export class AllegroAuthorizationError extends Error {
  readonly status = 403;
  readonly operation: string;

  constructor(operation: string, detail?: string) {
    super(
      detail
        ? `Allegro authorization denied during ${operation} (HTTP 403): ${detail}`
        : `Allegro authorization denied during ${operation} (HTTP 403).`,
    );
    this.name = "AllegroAuthorizationError";
    this.operation = operation;
  }
}

/**
 * Thrown when Allegro responds with any other non-2xx HTTP status.
 */
export class AllegroApiError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly operation: string;

  constructor(
    operation: string,
    status: number,
    statusText: string,
    detail?: string,
  ) {
    super(
      detail
        ? `Allegro ${operation} failed (${status} ${statusText}): ${detail}`
        : `Allegro ${operation} failed (${status} ${statusText}).`,
    );
    this.name = "AllegroApiError";
    this.operation = operation;
    this.status = status;
    this.statusText = statusText;
  }
}

async function extractAllegroErrorDetail(
  response: Response,
): Promise<string | undefined> {
  const raw = await response.text().catch(() => "");
  if (!raw.trim()) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && Array.isArray(parsed["errors"])) {
      const first = parsed["errors"][0];
      if (isRecord(first)) {
        const msg =
          typeof first["userMessage"] === "string"
            ? first["userMessage"]
            : typeof first["message"] === "string"
              ? first["message"]
              : undefined;
        if (msg) {
          return msg;
        }
      }
    }
    if (isRecord(parsed) && typeof parsed["error_description"] === "string") {
      return parsed["error_description"];
    }
  } catch {
    // Fall back to truncated plain text
  }
  return raw.trim().slice(0, 240);
}

/**
 * Throws a typed Allegro error if `response.ok` is false, separating 401
 * authentication failures from 403 authorization/scope failures.
 */
export async function throwIfAllegroErrorResponse(
  response: Response,
  operation: string,
): Promise<void> {
  if (response.ok) {
    return;
  }
  const detail = await extractAllegroErrorDetail(response);
  if (response.status === 401) {
    throw new AllegroAuthenticationError(operation, detail);
  }
  if (response.status === 403) {
    throw new AllegroAuthorizationError(operation, detail);
  }
  throw new AllegroApiError(
    operation,
    response.status,
    response.statusText,
    detail,
  );
}
