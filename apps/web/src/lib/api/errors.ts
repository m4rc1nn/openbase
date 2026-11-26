import type { InvalidParam, ProblemDetails } from "@openbase/contracts";

export type { InvalidParam };

export interface ApiProblemErrorParams {
  readonly status: number;
  readonly type: string;
  readonly title: string;
  readonly detail?: string;
  readonly instance?: string;
  readonly correlationId?: string;
  readonly invalidParams?: readonly InvalidParam[];
  readonly isNetworkError?: boolean;
  readonly isTimeout?: boolean;
}

export class ApiProblemError extends Error {
  readonly status: number;
  readonly type: string;
  readonly title: string;
  readonly detail?: string;
  readonly instance?: string;
  readonly correlationId?: string;
  readonly invalidParams?: readonly InvalidParam[];
  readonly isNetworkError: boolean;
  readonly isTimeout: boolean;

  constructor(params: ApiProblemErrorParams) {
    super(params.detail ?? params.title);
    this.name = "ApiProblemError";
    this.status = params.status;
    this.type = params.type;
    this.title = params.title;
    this.detail = params.detail;
    this.instance = params.instance;
    this.correlationId = params.correlationId;
    this.invalidParams = params.invalidParams;
    this.isNetworkError = params.isNetworkError ?? false;
    this.isTimeout = params.isTimeout ?? false;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readOptionalNumber(
  record: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function readInvalidParams(
  record: Record<string, unknown>,
): readonly InvalidParam[] | undefined {
  const raw = record["invalidParams"];
  if (!Array.isArray(raw)) {
    return undefined;
  }

  const parsed: InvalidParam[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    const name = readOptionalString(item, "name");
    const reason = readOptionalString(item, "reason");
    if (name && reason) {
      parsed.push({ name, reason });
    }
  }

  return parsed.length > 0 ? parsed : undefined;
}

export function isProblemDetailsPayload(
  value: unknown,
): value is ProblemDetails {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value["type"] === "string" &&
    typeof value["title"] === "string" &&
    typeof value["status"] === "number"
  );
}

export function isApiProblemError(error: unknown): error is ApiProblemError {
  return error instanceof ApiProblemError;
}

export function isAbortError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) {
    return false;
  }
  return error.name === "AbortError";
}

export async function parseApiErrorResponse(
  response: Response,
): Promise<ApiProblemError> {
  const status = response.status;
  const fallbackTitle = response.statusText || `Request failed (${status})`;
  const headerCorrelationId = response.headers.get("x-request-id") ?? undefined;
  const contentType = (
    response.headers.get("content-type") ?? ""
  ).toLowerCase();

  const rawText = await response.text().catch(() => "");

  const trimmedText = rawText.trim();
  const expectsJson =
    contentType.includes("application/problem+json") ||
    contentType.includes("application/json") ||
    contentType.includes("+json");

  if (trimmedText.length > 0 && (expectsJson || trimmedText.startsWith("{"))) {
    try {
      const parsed: unknown = JSON.parse(trimmedText);
      if (isProblemDetailsPayload(parsed)) {
        const record: Record<string, unknown> = { ...parsed };
        return new ApiProblemError({
          status: readOptionalNumber(record, "status") ?? status,
          type: parsed.type,
          title: parsed.title,
          detail: parsed.detail,
          instance: parsed.instance,
          correlationId: parsed.correlationId ?? headerCorrelationId,
          invalidParams: readInvalidParams(record),
        });
      }

      if (isRecord(parsed)) {
        const message =
          readOptionalString(parsed, "detail") ??
          readOptionalString(parsed, "message") ??
          readOptionalString(parsed, "error");
        const title = readOptionalString(parsed, "title") ?? fallbackTitle;

        return new ApiProblemError({
          status,
          type: "about:blank",
          title,
          detail: message,
          correlationId:
            readOptionalString(parsed, "correlationId") ?? headerCorrelationId,
          invalidParams: readInvalidParams(parsed),
        });
      }
    } catch {
      // Fall through to plain-text error handling when response body is invalid JSON.
    }
  }

  const detail =
    trimmedText.length > 0 && !contentType.includes("text/html")
      ? trimmedText.slice(0, 500)
      : fallbackTitle;

  return new ApiProblemError({
    status,
    type: "about:blank",
    title: fallbackTitle,
    detail,
    correlationId: headerCorrelationId,
  });
}
