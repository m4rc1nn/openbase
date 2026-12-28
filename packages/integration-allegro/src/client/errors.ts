import {
  IntegrationApiError,
  IntegrationAuthenticationError,
  IntegrationAuthorizationError,
  isRecord,
} from "@openbase/integrations-core";

/**
 * Thrown when Allegro rejects the request with HTTP 401 (expired or invalid access token).
 */
export class AllegroAuthenticationError extends IntegrationAuthenticationError {
  constructor(operation: string, detail?: string) {
    super(
      "ALLEGRO",
      operation,
      detail
        ? `Allegro authentication failed during ${operation} (HTTP 401): ${detail}`
        : `Allegro authentication failed during ${operation} (HTTP 401).`,
    );
    this.name = "AllegroAuthenticationError";
  }
}

/**
 * Thrown when Allegro rejects the request with HTTP 403 (valid token, insufficient scopes or forbidden resource).
 */
export class AllegroAuthorizationError extends IntegrationAuthorizationError {
  constructor(operation: string, detail?: string) {
    super(
      "ALLEGRO",
      operation,
      detail
        ? `Allegro authorization denied during ${operation} (HTTP 403): ${detail}`
        : `Allegro authorization denied during ${operation} (HTTP 403).`,
    );
    this.name = "AllegroAuthorizationError";
  }
}

/**
 * Thrown when Allegro responds with any other non-2xx HTTP status.
 */
export class AllegroApiError extends IntegrationApiError {
  constructor(
    operation: string,
    status: number,
    statusText: string,
    detail?: string,
  ) {
    super(
      "ALLEGRO",
      operation,
      status,
      statusText,
      detail
        ? `Allegro ${operation} failed (${status} ${statusText}): ${detail}`
        : `Allegro ${operation} failed (${status} ${statusText}).`,
    );
    this.name = "AllegroApiError";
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
