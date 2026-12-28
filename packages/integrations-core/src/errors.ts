export interface IntegrationErrorOptions {
  readonly provider: string;
  readonly operation: string;
  readonly message: string;
  readonly status?: number;
  readonly retryable?: boolean;
  readonly code?: string;
  readonly cause?: unknown;
}

export class IntegrationError extends Error {
  readonly provider: string;
  readonly operation: string;
  readonly status?: number;
  readonly retryable: boolean;
  readonly code?: string;

  constructor(options: IntegrationErrorOptions) {
    super(
      options.message,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "IntegrationError";
    this.provider = options.provider;
    this.operation = options.operation;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.code = options.code;
  }
}

export class IntegrationAuthenticationError extends IntegrationError {
  override readonly status = 401;

  constructor(
    provider: string,
    operation: string,
    message: string,
    code?: string,
  ) {
    super({
      provider,
      operation,
      message,
      status: 401,
      retryable: false,
      code,
    });
    this.name = "IntegrationAuthenticationError";
  }
}

export class IntegrationAuthorizationError extends IntegrationError {
  override readonly status = 403;

  constructor(
    provider: string,
    operation: string,
    message: string,
    code?: string,
  ) {
    super({
      provider,
      operation,
      message,
      status: 403,
      retryable: false,
      code,
    });
    this.name = "IntegrationAuthorizationError";
  }
}

export class IntegrationNotFoundError extends IntegrationError {
  override readonly status: 404 | 410;

  constructor(
    provider: string,
    operation: string,
    message: string,
    status: 404 | 410 = 404,
    code?: string,
  ) {
    super({
      provider,
      operation,
      message,
      status,
      retryable: false,
      code,
    });
    this.name = "IntegrationNotFoundError";
    this.status = status;
  }
}

export class IntegrationRateLimitError extends IntegrationError {
  override readonly status = 429;
  readonly retryAfterMs?: number;

  constructor(
    provider: string,
    operation: string,
    message: string,
    retryAfterMs?: number,
    code?: string,
  ) {
    super({
      provider,
      operation,
      message,
      status: 429,
      retryable: true,
      code,
    });
    this.name = "IntegrationRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

export class IntegrationValidationError extends IntegrationError {
  override readonly status: 400 | 422;

  constructor(
    provider: string,
    operation: string,
    message: string,
    status: 400 | 422 = 422,
    code?: string,
  ) {
    super({
      provider,
      operation,
      message,
      status,
      retryable: false,
      code,
    });
    this.name = "IntegrationValidationError";
    this.status = status;
  }
}

export class IntegrationApiError extends IntegrationError {
  override readonly status: number;
  readonly statusText: string;

  constructor(
    provider: string,
    operation: string,
    status: number,
    statusText: string,
    message: string,
    code?: string,
  ) {
    super({
      provider,
      operation,
      message,
      status,
      retryable: status >= 500 || status === 408 || status === 429,
      code,
    });
    this.name = "IntegrationApiError";
    this.status = status;
    this.statusText = statusText;
  }
}

function parseRetryAfterHeaderMs(
  headerValue: string | null,
): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : undefined;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

async function defaultExtractDetail(
  response: Response,
): Promise<string | undefined> {
  const raw = await response.text().catch(() => "");
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 500) : undefined;
}

export async function throwIfIntegrationErrorResponse(params: {
  readonly provider: string;
  readonly operation: string;
  readonly response: Response;
  readonly extractDetail?: (response: Response) => Promise<string | undefined>;
  readonly formatMessage?: (detail?: string) => string;
}): Promise<void> {
  const { provider, operation, response } = params;
  if (response.ok) {
    return;
  }

  const extractor = params.extractDetail ?? defaultExtractDetail;
  const detail = await extractor(response);
  const message = params.formatMessage
    ? params.formatMessage(detail)
    : detail
      ? `${provider} ${operation} failed (${response.status} ${response.statusText}): ${detail}`
      : `${provider} ${operation} failed (${response.status} ${response.statusText}).`;

  if (response.status === 401) {
    throw new IntegrationAuthenticationError(provider, operation, message);
  }
  if (response.status === 403) {
    throw new IntegrationAuthorizationError(provider, operation, message);
  }
  if (response.status === 404 || response.status === 410) {
    throw new IntegrationNotFoundError(
      provider,
      operation,
      message,
      response.status,
    );
  }
  if (response.status === 429) {
    throw new IntegrationRateLimitError(
      provider,
      operation,
      message,
      parseRetryAfterHeaderMs(response.headers.get("retry-after")),
    );
  }
  if (response.status === 400 || response.status === 422) {
    throw new IntegrationValidationError(
      provider,
      operation,
      message,
      response.status,
    );
  }
  throw new IntegrationApiError(
    provider,
    operation,
    response.status,
    response.statusText,
    message,
  );
}
