import { Type } from "@sinclair/typebox";
import {
  createSchemaValidator,
  IntegrationApiError,
  IntegrationAuthenticationError,
  IntegrationAuthorizationError,
} from "@openbase/integrations-core";

const AllegroErrorItemSchema = Type.Object({
  userMessage: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  message: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

const AllegroErrorsBodySchema = Type.Object({
  errors: Type.Array(AllegroErrorItemSchema, { minItems: 1 }),
});

const AllegroOAuthErrorBodySchema = Type.Object({
  error_description: Type.String({ minLength: 1 }),
});

const allegroErrorsBodyValidator = createSchemaValidator(
  AllegroErrorsBodySchema,
);
const allegroOAuthErrorBodyValidator = createSchemaValidator(
  AllegroOAuthErrorBodySchema,
);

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
  const trimmed = (await response.text().catch(() => "")).trim();
  if (!trimmed) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (allegroErrorsBodyValidator.check(parsed)) {
      const first = parsed.errors[0];
      const msg = first?.userMessage ?? first?.message;
      if (msg) {
        return msg;
      }
    }
    if (allegroOAuthErrorBodyValidator.check(parsed)) {
      return parsed.error_description;
    }
  } catch {
    // Non-JSON error body (e.g. HTML from a proxy/gateway); fall back to plain text.
  }
  return trimmed.slice(0, 240);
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
