import { isApiProblemError, type InvalidParam } from "./errors";

export type ErrorOperationKind = "read" | "write" | "dispatch";

export interface FormattedFieldError {
  readonly field: string;
  readonly message: string;
  readonly rawField: string;
}

export interface TechnicalErrorDetails {
  readonly code?: string;
  readonly status?: number;
  readonly type?: string;
  readonly correlationId?: string;
  readonly rawDetail?: string;
}

export interface HumanErrorPresentation {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly fieldErrors: readonly FormattedFieldError[];
  readonly technicalDetails: TechnicalErrorDetails | null;
}

export interface FormatErrorOptions {
  readonly operationKind?: ErrorOperationKind;
}

export type ErrorProblemKey =
  | "bad-request"
  | "validation-error"
  | "unauthorized"
  | "forbidden"
  | "not-found"
  | "method-not-allowed"
  | "conflict"
  | "gone"
  | "unprocessable-entity"
  | "too-many-requests"
  | "internal-server-error"
  | "bad-gateway"
  | "service-unavailable"
  | "gateway-timeout"
  | "password-change-required"
  | "setup-already-completed"
  | "payload-too-large"
  | "csrf-validation-failed"
  | "invalid-proxy-path"
  | "proxy-path-not-allowed"
  | "bff-misconfigured"
  | "network-error"
  | "invalid-json-response"
  | "readiness-check-failed"
  | "unknown-error";

export type ErrorUncertainProblemKey =
  | "network-error"
  | "gateway-timeout"
  | "bad-gateway"
  | "service-unavailable"
  | "internal-server-error"
  | "invalid-json-response";

export type ErrorWorkerKey =
  | "workflow-failed"
  | "workflow-terminated"
  | "workflow-timed-out"
  | "workflow-cancelled"
  | "workflow-not-found"
  | "outbox-event-missing"
  | "outbox-dispatch-failed"
  | "outbox-dead-letter"
  | "sync-workflow-error"
  | "integration-auth-error"
  | "integration-forbidden"
  | "integration-not-found"
  | "integration-rate-limit"
  | "integration-validation-error"
  | "integration-api-error"
  | "integration-error"
  | "unknown-worker-error";

export type ErrorUncertainWorkerKey =
  | "workflow-timed-out"
  | "workflow-terminated"
  | "workflow-not-found"
  | "outbox-dispatch-failed";

export type ErrorFieldKey =
  | "unknown"
  | "email"
  | "password"
  | "currentPassword"
  | "newPassword"
  | "name"
  | "sku"
  | "ean"
  | "priceGross"
  | "purchasePriceGross"
  | "currency"
  | "quantity"
  | "expiresAt"
  | "plannedAt"
  | "receivedAt"
  | "supplierName"
  | "externalDocumentNumber"
  | "notes"
  | "category"
  | "description"
  | "status"
  | "reason"
  | "role"
  | "minStockAlert"
  | "maxPublishedStock"
  | "weightKg"
  | "lengthCm"
  | "widthCm"
  | "heightCm"
  | "customerEmail"
  | "customerPhone"
  | "pickupPointId"
  | "items"
  | "variants"
  | "components"
  | "redirectUri"
  | "provider"
  | "code"
  | "state"
  | "trackingNumber"
  | "integrationId";

export type ErrorValidationKey =
  | "required"
  | "minLength"
  | "maxLength"
  | "minItems"
  | "maxItems"
  | "min"
  | "exclusiveMin"
  | "max"
  | "exclusiveMax"
  | "integer"
  | "number"
  | "string"
  | "boolean"
  | "formatEmail"
  | "formatUrl"
  | "formatDate"
  | "formatDateTime"
  | "formatUuid"
  | "invalidFormat"
  | "enum"
  | "additionalProperties"
  | "invalidValue";

export type ErrorMessageKey =
  | `types.${ErrorProblemKey}.title`
  | `types.${ErrorProblemKey}.description`
  | `types.${ErrorUncertainProblemKey}.writeDescription`
  | `types.${ErrorUncertainProblemKey}.dispatchDescription`
  | `worker.${ErrorWorkerKey}.title`
  | `worker.${ErrorWorkerKey}.description`
  | `worker.${ErrorUncertainWorkerKey}.writeDescription`
  | `worker.${ErrorUncertainWorkerKey}.dispatchDescription`
  | `fields.${ErrorFieldKey}`
  | "fields.itemIndex"
  | `validation.${ErrorValidationKey}`;

export type ErrorTranslateFn = (
  key: ErrorMessageKey,
  values?: Record<string, string | number | Date>,
) => string;

const PROBLEM_SLUG_MAP: Readonly<Record<string, ErrorProblemKey>> = {
  "bad-request": "bad-request",
  "validation-error": "validation-error",
  unauthorized: "unauthorized",
  forbidden: "forbidden",
  "not-found": "not-found",
  "method-not-allowed": "method-not-allowed",
  conflict: "conflict",
  gone: "gone",
  "unprocessable-entity": "unprocessable-entity",
  "too-many-requests": "too-many-requests",
  "internal-server-error": "internal-server-error",
  "bad-gateway": "bad-gateway",
  "service-unavailable": "service-unavailable",
  "gateway-timeout": "gateway-timeout",
  "password-change-required": "password-change-required",
  "setup-already-completed": "setup-already-completed",
  "payload-too-large": "payload-too-large",
  "csrf-validation-failed": "csrf-validation-failed",
  "invalid-proxy-path": "invalid-proxy-path",
  "proxy-path-not-allowed": "proxy-path-not-allowed",
  "bff-misconfigured": "bff-misconfigured",
  "network-error": "network-error",
  "invalid-json-response": "invalid-json-response",
  "readiness-check-failed": "readiness-check-failed",
};

const WORKER_CODE_TO_KEY: Readonly<Record<string, ErrorWorkerKey>> = {
  WORKFLOW_FAILED: "workflow-failed",
  WORKFLOW_TERMINATED: "workflow-terminated",
  WORKFLOW_TIMED_OUT: "workflow-timed-out",
  WORKFLOW_CANCELLED: "workflow-cancelled",
  WORKFLOW_NOT_FOUND: "workflow-not-found",
  OUTBOX_EVENT_MISSING: "outbox-event-missing",
  OUTBOX_DISPATCH_FAILED: "outbox-dispatch-failed",
  OUTBOX_DEAD_LETTER: "outbox-dead-letter",
  SYNC_WORKFLOW_ERROR: "sync-workflow-error",
  INTEGRATION_AUTH_ERROR: "integration-auth-error",
  INTEGRATION_FORBIDDEN: "integration-forbidden",
  INTEGRATION_NOT_FOUND: "integration-not-found",
  INTEGRATION_RATE_LIMIT: "integration-rate-limit",
  INTEGRATION_VALIDATION_ERROR: "integration-validation-error",
  INTEGRATION_API_ERROR: "integration-api-error",
  INTEGRATION_ERROR: "integration-error",
  // Legacy JS class names stored in older sync_runs rows
  IntegrationAuthenticationError: "integration-auth-error",
  IntegrationAuthorizationError: "integration-forbidden",
  IntegrationNotFoundError: "integration-not-found",
  IntegrationRateLimitError: "integration-rate-limit",
  IntegrationValidationError: "integration-validation-error",
  IntegrationApiError: "integration-api-error",
  IntegrationError: "integration-error",
};

function resolveWorkerErrorKey(code: string): ErrorWorkerKey | undefined {
  const direct = WORKER_CODE_TO_KEY[code];
  if (direct) {
    return direct;
  }
  if (code.endsWith("AuthenticationError")) {
    return "integration-auth-error";
  }
  if (code.endsWith("AuthorizationError")) {
    return "integration-forbidden";
  }
  if (code.endsWith("RateLimitError")) {
    return "integration-rate-limit";
  }
  if (code.endsWith("ValidationError")) {
    return "integration-validation-error";
  }
  if (code.endsWith("NotFoundError")) {
    return "integration-not-found";
  }
  if (code.endsWith("ApiError")) {
    return "integration-api-error";
  }
  return undefined;
}

const HTTP_STATUS_TO_SLUG: Readonly<Record<number, ErrorProblemKey>> = {
  400: "bad-request",
  401: "unauthorized",
  403: "forbidden",
  404: "not-found",
  405: "method-not-allowed",
  409: "conflict",
  410: "gone",
  413: "payload-too-large",
  422: "unprocessable-entity",
  429: "too-many-requests",
  502: "bad-gateway",
  503: "service-unavailable",
  504: "gateway-timeout",
};

const UNCERTAIN_PROBLEM_KEY_MAP: Readonly<
  Partial<Record<ErrorProblemKey, ErrorUncertainProblemKey>>
> = {
  "network-error": "network-error",
  "gateway-timeout": "gateway-timeout",
  "bad-gateway": "bad-gateway",
  "service-unavailable": "service-unavailable",
  "internal-server-error": "internal-server-error",
  "invalid-json-response": "invalid-json-response",
};

const UNCERTAIN_WORKER_KEY_MAP: Readonly<
  Partial<Record<ErrorWorkerKey, ErrorUncertainWorkerKey>>
> = {
  "workflow-timed-out": "workflow-timed-out",
  "workflow-terminated": "workflow-terminated",
  "workflow-not-found": "workflow-not-found",
  "outbox-dispatch-failed": "outbox-dispatch-failed",
};

const DOMAIN_CONTEXT_SLUGS = new Set<ErrorProblemKey>([
  "conflict",
  "unprocessable-entity",
  "bad-request",
]);

const FIELD_KEY_MAP: Readonly<Record<string, ErrorFieldKey>> = {
  email: "email",
  password: "password",
  currentPassword: "currentPassword",
  newPassword: "newPassword",
  name: "name",
  sku: "sku",
  ean: "ean",
  priceGross: "priceGross",
  purchasePriceGross: "purchasePriceGross",
  currency: "currency",
  quantity: "quantity",
  expiresAt: "expiresAt",
  plannedAt: "plannedAt",
  receivedAt: "receivedAt",
  supplierName: "supplierName",
  externalDocumentNumber: "externalDocumentNumber",
  notes: "notes",
  category: "category",
  description: "description",
  status: "status",
  reason: "reason",
  role: "role",
  minStockAlert: "minStockAlert",
  maxPublishedStock: "maxPublishedStock",
  weightKg: "weightKg",
  lengthCm: "lengthCm",
  widthCm: "widthCm",
  heightCm: "heightCm",
  customerEmail: "customerEmail",
  customerPhone: "customerPhone",
  pickupPointId: "pickupPointId",
  items: "items",
  variants: "variants",
  components: "components",
  redirectUri: "redirectUri",
  provider: "provider",
  code: "code",
  state: "state",
  trackingNumber: "trackingNumber",
  integrationId: "integrationId",
};

const UNSAFE_DETAIL_PATTERNS: readonly RegExp[] = [
  /\n\s+at\s+/,
  /\b(SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM|DROP\s+(TABLE|INDEX|DATABASE)|ALTER\s+TABLE|TRUNCATE\s+TABLE)\b/i,
  /\brelation\s+"[^"]+"/i,
  /\bconstraint\s+"[^"]+"/i,
  /\bSQLSTATE\b/i,
  /\bsyntax error\b/i,
  /\b(ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|EPIPE)\b/,
  /\b(TypeError|ReferenceError|SyntaxError|RangeError|FastifyError|DatabaseError|PostgresError|ApplicationFailure|ActivityFailure|WorkflowFailure)\b/,
  /\bIntegration[A-Za-z]*Error\b/,
  /\b[A-Z][A-Za-z0-9]*(Api|Authentication|Authorization|RateLimit)Error\b/,
  /\bBearer\s+\S+/i,
  /\b(access_token|refresh_token|client_secret|id_token|api_key|authorization)\b/i,
  /\bpassword\s*[:=]/i,
  /\b(code|state|token)=[^\s&]+/i,
  /\bRoute\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+/i,
  /\bBFF proxy\b/i,
  /^An internal server error occurred\b/i,
  /^The request body or parameters failed validation\b/i,
  /^Unable to communicate with the OpenBase server\b/i,
  /^The server returned (an empty body|a non-JSON payload)\b/i,
  /^The requested proxy path\b/i,
  /^HTTP method .+ is not allowed\b/i,
];

const MAX_DIAGNOSTIC_LENGTH = 300;
const MAX_SAFE_DOMAIN_DETAIL_LENGTH = 220;

export function extractProblemSlug(type: string | undefined): string | null {
  if (!type || type === "about:blank") {
    return null;
  }

  if (type.startsWith("urn:problem-type:")) {
    const slug = type.slice("urn:problem-type:".length).trim();
    return slug.length > 0 ? slug : null;
  }

  const marker = "/problems/";
  const idx = type.lastIndexOf(marker);
  if (idx !== -1) {
    const slug = type
      .slice(idx + marker.length)
      .split(/[?#]/)[0]
      ?.trim();
    return slug && slug.length > 0 ? slug : null;
  }

  return null;
}

export function sanitizeDiagnosticText(
  raw: string | undefined,
): string | undefined {
  if (!raw) {
    return undefined;
  }

  const withoutStack = raw.split(/\r?\n\s+at\s+/)[0] ?? "";
  let cleaned = withoutStack.replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) {
    return undefined;
  }

  cleaned = cleaned
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]")
    .replace(
      /\b(access_token|refresh_token|client_secret|id_token|api_key|password|authorization)(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,&;]+)/gi,
      "$1$2[redacted]",
    )
    .replace(/\b(code|state|token)=([^\s&;,]+)/gi, "$1=[redacted]")
    .replace(
      /\b(SELECT\s+.{0,160}\s+FROM\s+\S+|INSERT\s+INTO\s+.{0,160}|UPDATE\s+\S+\s+SET\s+.{0,160}|DELETE\s+FROM\s+.{0,160}|DROP\s+(?:TABLE|INDEX|DATABASE)\s+.{0,80}|ALTER\s+TABLE\s+.{0,120}|TRUNCATE\s+TABLE\s+.{0,80})/gi,
      "[database query redacted]",
    );

  if (cleaned.length > MAX_DIAGNOSTIC_LENGTH) {
    return `${cleaned.slice(0, MAX_DIAGNOSTIC_LENGTH - 1)}…`;
  }

  return cleaned;
}

export function isSafeDomainDetail(raw: string | undefined): boolean {
  if (!raw) {
    return false;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SAFE_DOMAIN_DETAIL_LENGTH) {
    return false;
  }

  for (const pattern of UNSAFE_DETAIL_PATTERNS) {
    if (pattern.test(trimmed)) {
      return false;
    }
  }

  return true;
}

function humanizeFieldSegment(segment: string): string {
  const spaced = segment
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (spaced.length === 0) {
    return segment;
  }
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

export function formatFieldLabel(rawName: string, t: ErrorTranslateFn): string {
  const cleaned = rawName
    .replace(/^\/+/, "")
    .replace(/^(body|querystring|params|query)\./, "")
    .replace(/\//g, ".")
    .trim();

  if (cleaned.length === 0 || cleaned === "unknown") {
    return t("fields.unknown");
  }

  const parts = cleaned.split(".").filter((part) => part.length > 0);
  if (parts.length === 0) {
    return t("fields.unknown");
  }

  const translatedParts = parts.map((part) => {
    if (/^\d+$/.test(part)) {
      return t("fields.itemIndex", { index: Number.parseInt(part, 10) + 1 });
    }
    const mappedField = FIELD_KEY_MAP[part];
    if (mappedField) {
      return t(`fields.${mappedField}`);
    }
    return humanizeFieldSegment(part);
  });

  return translatedParts.join(" — ");
}

export function formatValidationReason(
  rawReason: string,
  t: ErrorTranslateFn,
): string {
  const trimmed = rawReason.trim();
  if (trimmed.length === 0) {
    return t("validation.invalidValue");
  }

  if (/must have required property/i.test(trimmed)) {
    return t("validation.required");
  }

  const minLen = /must NOT have fewer than (\d+) characters?/i.exec(trimmed);
  if (minLen?.[1]) {
    return t("validation.minLength", { count: Number.parseInt(minLen[1], 10) });
  }

  const maxLen = /must NOT have more than (\d+) characters?/i.exec(trimmed);
  if (maxLen?.[1]) {
    return t("validation.maxLength", { count: Number.parseInt(maxLen[1], 10) });
  }

  const minItems = /must NOT have fewer than (\d+) items?/i.exec(trimmed);
  if (minItems?.[1]) {
    return t("validation.minItems", {
      count: Number.parseInt(minItems[1], 10),
    });
  }

  const maxItems = /must NOT have more than (\d+) items?/i.exec(trimmed);
  if (maxItems?.[1]) {
    return t("validation.maxItems", {
      count: Number.parseInt(maxItems[1], 10),
    });
  }

  const gte = /must be >= (-?\d+(?:\.\d+)?)/i.exec(trimmed);
  if (gte?.[1]) {
    return t("validation.min", { value: gte[1] });
  }

  const gt = /must be > (-?\d+(?:\.\d+)?)/i.exec(trimmed);
  if (gt?.[1]) {
    return t("validation.exclusiveMin", { value: gt[1] });
  }

  const lte = /must be <= (-?\d+(?:\.\d+)?)/i.exec(trimmed);
  if (lte?.[1]) {
    return t("validation.max", { value: lte[1] });
  }

  const lt = /must be < (-?\d+(?:\.\d+)?)/i.exec(trimmed);
  if (lt?.[1]) {
    return t("validation.exclusiveMax", { value: lt[1] });
  }

  if (/must be integer/i.test(trimmed)) {
    return t("validation.integer");
  }

  if (/must be number/i.test(trimmed)) {
    return t("validation.number");
  }

  if (/must be string/i.test(trimmed)) {
    return t("validation.string");
  }

  if (/must be boolean/i.test(trimmed)) {
    return t("validation.boolean");
  }

  const formatMatch = /must match format "([^"]+)"/i.exec(trimmed);
  if (formatMatch?.[1]) {
    switch (formatMatch[1]) {
      case "email":
        return t("validation.formatEmail");
      case "uri":
      case "url":
        return t("validation.formatUrl");
      case "date":
        return t("validation.formatDate");
      case "date-time":
        return t("validation.formatDateTime");
      case "uuid":
        return t("validation.formatUuid");
      default:
        return t("validation.invalidFormat");
    }
  }

  if (/must be equal to one of the allowed values/i.test(trimmed)) {
    return t("validation.enum");
  }

  if (/must NOT have additional properties/i.test(trimmed)) {
    return t("validation.additionalProperties");
  }

  return t("validation.invalidValue");
}

function formatInvalidParams(
  invalidParams: readonly InvalidParam[] | undefined,
  t: ErrorTranslateFn,
): readonly FormattedFieldError[] {
  if (!invalidParams || invalidParams.length === 0) {
    return [];
  }

  return invalidParams.map((param) => ({
    rawField: param.name,
    field: formatFieldLabel(param.name, t),
    message: formatValidationReason(param.reason, t),
  }));
}

function resolveProblemDescription(
  key: ErrorProblemKey,
  operationKind: ErrorOperationKind,
  t: ErrorTranslateFn,
): string {
  const uncertainKey = UNCERTAIN_PROBLEM_KEY_MAP[key];
  if (uncertainKey) {
    if (operationKind === "write") {
      return t(`types.${uncertainKey}.writeDescription`);
    }
    if (operationKind === "dispatch") {
      return t(`types.${uncertainKey}.dispatchDescription`);
    }
  }
  return t(`types.${key}.description`);
}

function resolveWorkerDescription(
  key: ErrorWorkerKey,
  operationKind: ErrorOperationKind,
  t: ErrorTranslateFn,
): string {
  const uncertainKey = UNCERTAIN_WORKER_KEY_MAP[key];
  if (uncertainKey) {
    if (operationKind === "write") {
      return t(`worker.${uncertainKey}.writeDescription`);
    }
    if (operationKind === "dispatch") {
      return t(`worker.${uncertainKey}.dispatchDescription`);
    }
  }
  return t(`worker.${key}.description`);
}

function classifyProblemKey(error: {
  readonly type: string;
  readonly status: number;
  readonly isNetworkError: boolean;
  readonly isTimeout: boolean;
}): ErrorProblemKey {
  // 1 & 2. RFC 9457 type / known BFF or client slug
  const slug = extractProblemSlug(error.type);
  if (slug) {
    const mapped = PROBLEM_SLUG_MAP[slug];
    if (mapped) {
      return mapped;
    }
  }

  // 4. HTTP status fallback (when type is about:blank or unknown URI)
  const statusSlug = HTTP_STATUS_TO_SLUG[error.status];
  if (statusSlug) {
    return statusSlug;
  }
  if (error.status >= 500) {
    return "internal-server-error";
  }

  // 5. Network / timeout fallback
  if (error.isTimeout) {
    return "gateway-timeout";
  }
  if (error.isNetworkError) {
    return "network-error";
  }

  // 6. Safe generic fallback
  return "unknown-error";
}

function compactTechnicalDetails(
  details: TechnicalErrorDetails,
): TechnicalErrorDetails | null {
  const hasAny =
    details.code !== undefined ||
    details.status !== undefined ||
    details.type !== undefined ||
    details.correlationId !== undefined ||
    details.rawDetail !== undefined;

  if (!hasAny) {
    return null;
  }

  return {
    ...(details.code !== undefined ? { code: details.code } : {}),
    ...(details.status !== undefined ? { status: details.status } : {}),
    ...(details.type !== undefined ? { type: details.type } : {}),
    ...(details.correlationId !== undefined
      ? { correlationId: details.correlationId }
      : {}),
    ...(details.rawDetail !== undefined
      ? { rawDetail: details.rawDetail }
      : {}),
  };
}

export function formatHumanError(
  error: unknown,
  t: ErrorTranslateFn,
  options: FormatErrorOptions = {},
): HumanErrorPresentation {
  const operationKind = options.operationKind ?? "read";

  if (isApiProblemError(error)) {
    const key = classifyProblemKey(error);
    const title = t(`types.${key}.title`);
    const baseDescription = resolveProblemDescription(key, operationKind, t);

    const fieldErrors = formatInvalidParams(error.invalidParams, t);
    const sanitizedDetail = sanitizeDiagnosticText(error.detail);

    const shouldAppendSafeDomainDetail =
      DOMAIN_CONTEXT_SLUGS.has(key) &&
      fieldErrors.length === 0 &&
      isSafeDomainDetail(error.detail);

    const description =
      shouldAppendSafeDomainDetail && error.detail
        ? `${baseDescription} ${error.detail.trim()}`
        : baseDescription;

    const problemSlug = extractProblemSlug(error.type);
    const technicalDetails = compactTechnicalDetails({
      status: error.status > 0 ? error.status : undefined,
      type:
        problemSlug ?? (error.type !== "about:blank" ? error.type : undefined),
      correlationId: error.correlationId,
      rawDetail: shouldAppendSafeDomainDetail ? undefined : sanitizedDetail,
    });

    return {
      key,
      title,
      description,
      fieldErrors,
      technicalDetails,
    };
  }

  if (error instanceof Error) {
    const rawDetail = sanitizeDiagnosticText(error.message);
    return {
      key: "unknown-error",
      title: t("types.unknown-error.title"),
      description: t("types.unknown-error.description"),
      fieldErrors: [],
      technicalDetails: compactTechnicalDetails({ rawDetail }),
    };
  }

  return {
    key: "unknown-error",
    title: t("types.unknown-error.title"),
    description: t("types.unknown-error.description"),
    fieldErrors: [],
    technicalDetails: null,
  };
}

export function formatWorkerError(
  errorCode: string | null | undefined,
  rawMessage: string | null | undefined,
  t: ErrorTranslateFn,
  options: FormatErrorOptions = {},
): HumanErrorPresentation {
  const operationKind = options.operationKind ?? "dispatch";
  const normalizedCode = errorCode?.trim() || undefined;
  const key: ErrorWorkerKey =
    (normalizedCode ? resolveWorkerErrorKey(normalizedCode) : undefined) ??
    "unknown-worker-error";

  const title = t(`worker.${key}.title`);
  const description = resolveWorkerDescription(key, operationKind, t);
  const sanitizedRaw = sanitizeDiagnosticText(rawMessage ?? undefined);

  return {
    key,
    title,
    description,
    fieldErrors: [],
    technicalDetails: compactTechnicalDetails({
      code: normalizedCode,
      rawDetail: sanitizedRaw,
    }),
  };
}
