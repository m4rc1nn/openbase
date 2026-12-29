import { Type } from "@sinclair/typebox";
import {
  createSchemaValidator,
  IntegrationApiError,
  IntegrationAuthenticationError,
  IntegrationAuthorizationError,
} from "@openbase/integrations-core";

const ErliErrorPayloadSchema = Type.Object({
  details: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

const ErliErrorBodySchema = Type.Object({
  errorCode: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  polishMessage: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  message: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  payload: Type.Optional(Type.Unknown()),
});

const erliErrorPayloadValidator = createSchemaValidator(ErliErrorPayloadSchema);
const erliErrorBodyValidator = createSchemaValidator(ErliErrorBodySchema);

/**
 * Thrown when Erli rejects a request with HTTP 401 (invalid or revoked API key).
 */
export class ErliAuthenticationError extends IntegrationAuthenticationError {
  constructor(operation: string, detail?: string) {
    super(
      "ERLI",
      operation,
      detail
        ? `Erli authentication failed during ${operation} (HTTP 401): ${detail}`
        : `Erli authentication failed during ${operation} (HTTP 401).`,
    );
    this.name = "ErliAuthenticationError";
  }
}

/**
 * Thrown when Erli rejects a request with HTTP 403 (valid key, missing scope).
 */
export class ErliAuthorizationError extends IntegrationAuthorizationError {
  constructor(operation: string, detail?: string) {
    super(
      "ERLI",
      operation,
      detail
        ? `Erli authorization denied during ${operation} (HTTP 403): ${detail}`
        : `Erli authorization denied during ${operation} (HTTP 403).`,
    );
    this.name = "ErliAuthorizationError";
  }
}

/**
 * Thrown when Erli responds with any other non-2xx HTTP status.
 */
export class ErliApiError extends IntegrationApiError {
  constructor(
    operation: string,
    status: number,
    statusText: string,
    detail?: string,
  ) {
    super(
      "ERLI",
      operation,
      status,
      statusText,
      detail
        ? `Erli ${operation} failed (${status} ${statusText}): ${detail}`
        : `Erli ${operation} failed (${status} ${statusText}).`,
    );
    this.name = "ErliApiError";
  }
}

async function extractErliErrorDetail(
  response: Response,
): Promise<string | undefined> {
  const trimmed = (await response.text().catch(() => "")).trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (erliErrorBodyValidator.check(parsed)) {
      const details = erliErrorPayloadValidator.check(parsed.payload)
        ? parsed.payload.details
        : undefined;
      const message = parsed.polishMessage ?? parsed.message;
      const parts = [parsed.errorCode, message, details].filter(Boolean);
      if (parts.length > 0) {
        return parts.join(": ");
      }
    }
  } catch {
    // Non-JSON error body (e.g. HTML from a proxy/gateway); fall back to plain text.
  }
  return trimmed.slice(0, 240);
}

/**
 * Throws a typed Erli error if `response.ok` is false, separating 401
 * authentication failures from 403 authorization/scope failures.
 */
export async function throwIfErliErrorResponse(
  response: Response,
  operation: string,
): Promise<void> {
  if (response.ok) {
    return;
  }
  const detail = await extractErliErrorDetail(response);
  if (response.status === 401) {
    throw new ErliAuthenticationError(operation, detail);
  }
  if (response.status === 403) {
    throw new ErliAuthorizationError(operation, detail);
  }
  throw new ErliApiError(
    operation,
    response.status,
    response.statusText,
    detail,
  );
}
