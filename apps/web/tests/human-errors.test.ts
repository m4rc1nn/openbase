import { describe, expect, it } from "vitest";
import enMessages from "../messages/en.json";
import plMessages from "../messages/pl.json";
import { ApiProblemError } from "../src/lib/api/errors";
import {
  formatFieldLabel,
  formatHumanError,
  formatValidationReason,
  formatWorkerError,
  isSafeDomainDetail,
  sanitizeDiagnosticText,
  type ErrorTranslateFn,
} from "../src/lib/api/human-errors";

function createCatalogTranslator(
  errorsNode: Record<string, unknown>,
): ErrorTranslateFn {
  return (key, values) => {
    const parts = key.split(".");
    let cursor: unknown = errorsNode;
    for (const part of parts) {
      if (typeof cursor !== "object" || cursor === null || !(part in cursor)) {
        throw new Error(`Missing translation key: errors.${key}`);
      }
      cursor = Reflect.get(cursor, part);
    }
    if (typeof cursor !== "string") {
      throw new Error(`Translation key is not a string: errors.${key}`);
    }
    if (!values) {
      return cursor;
    }
    return cursor.replace(/\{(\w+)\}/g, (_, token: string) => {
      const replacement = values[token];
      return replacement === undefined ? `{${token}}` : String(replacement);
    });
  };
}

const tEn = createCatalogTranslator(enMessages.errors);
const tPl = createCatalogTranslator(plMessages.errors);

const ALL_KNOWN_PROBLEM_SLUGS = [
  "bad-request",
  "validation-error",
  "unauthorized",
  "forbidden",
  "not-found",
  "method-not-allowed",
  "conflict",
  "gone",
  "unprocessable-entity",
  "too-many-requests",
  "internal-server-error",
  "bad-gateway",
  "service-unavailable",
  "gateway-timeout",
  "password-change-required",
  "setup-already-completed",
  "payload-too-large",
  "csrf-validation-failed",
  "invalid-proxy-path",
  "proxy-path-not-allowed",
  "bff-misconfigured",
  "network-error",
  "invalid-json-response",
  "readiness-check-failed",
] as const;

const ALL_KNOWN_WORKER_CODES = [
  "WORKFLOW_FAILED",
  "WORKFLOW_TERMINATED",
  "WORKFLOW_TIMED_OUT",
  "WORKFLOW_CANCELLED",
  "WORKFLOW_NOT_FOUND",
  "OUTBOX_EVENT_MISSING",
  "OUTBOX_DISPATCH_FAILED",
  "OUTBOX_DEAD_LETTER",
  "SYNC_WORKFLOW_ERROR",
  "INTEGRATION_AUTH_ERROR",
  "INTEGRATION_FORBIDDEN",
  "INTEGRATION_NOT_FOUND",
  "INTEGRATION_RATE_LIMIT",
  "INTEGRATION_VALIDATION_ERROR",
  "INTEGRATION_API_ERROR",
  "INTEGRATION_ERROR",
] as const;

const LEGACY_WORKER_ALIASES = [
  ["IntegrationAuthenticationError", "integration-auth-error"],
  ["IntegrationAuthorizationError", "integration-forbidden"],
  ["IntegrationNotFoundError", "integration-not-found"],
  ["IntegrationRateLimitError", "integration-rate-limit"],
  ["IntegrationValidationError", "integration-validation-error"],
  ["IntegrationApiError", "integration-api-error"],
  ["AllegroApiError", "integration-api-error"],
  ["InPostApiError", "integration-api-error"],
  ["IntegrationError", "integration-error"],
] as const;

describe("human-errors presenter", () => {
  it("translates all 24 known RFC 9457 / BFF problem types in both en and pl", () => {
    for (const slug of ALL_KNOWN_PROBLEM_SLUGS) {
      const err = new ApiProblemError({
        status: 400,
        type: `urn:problem-type:${slug}`,
        title: "Raw English Title",
        detail: "Raw technical detail",
        correlationId: "corr-123",
      });

      const en = formatHumanError(err, tEn, { operationKind: "read" });
      const pl = formatHumanError(err, tPl, { operationKind: "read" });

      expect(en.key).toBe(slug);
      expect(pl.key).toBe(slug);
      expect(en.title).not.toBe("Raw English Title");
      expect(pl.title).not.toBe("Raw English Title");
      expect(en.title.length).toBeGreaterThan(3);
      expect(pl.title.length).toBeGreaterThan(3);
      expect(en.description.length).toBeGreaterThan(10);
      expect(pl.description.length).toBeGreaterThan(10);
      expect(en.technicalDetails?.correlationId).toBe("corr-123");
      expect(pl.technicalDetails?.type).toBe(slug);
    }
  });

  it("extracts problem slugs from HTTP URI forms", () => {
    const err = new ApiProblemError({
      status: 409,
      type: "https://openbase.local/problems/conflict?foo=bar",
      title: "Conflict",
    });
    expect(formatHumanError(err, tPl).key).toBe("conflict");
  });

  it("translates all canonical worker codes and legacy aliases in en and pl", () => {
    for (const code of ALL_KNOWN_WORKER_CODES) {
      const en = formatWorkerError(code, "Internal stack failure", tEn);
      const pl = formatWorkerError(code, "Internal stack failure", tPl);

      expect(en.key).not.toBe("unknown-worker-error");
      expect(pl.key).not.toBe("unknown-worker-error");
      expect(en.title).not.toContain(code);
      expect(pl.title).not.toContain(code);
      expect(en.description).not.toContain(code);
      expect(pl.description).not.toContain(code);
      expect(en.technicalDetails?.code).toBe(code);
    }

    for (const [legacyCode, expectedKey] of LEGACY_WORKER_ALIASES) {
      const pl = formatWorkerError(legacyCode, "provider boom", tPl);
      expect(pl.key).toBe(expectedKey);
      expect(pl.title).not.toContain(legacyCode);
      expect(pl.description).not.toContain(legacyCode);
      expect(pl.technicalDetails?.code).toBe(legacyCode);
    }
  });

  it("uses safe fallback for unknown problem types, statuses, and worker codes", () => {
    const unknownProblem = new ApiProblemError({
      status: 418,
      type: "urn:problem-type:future-custom-error",
      title: "I am a teapot",
      detail: "Unexpected internal state",
    });
    const presented = formatHumanError(unknownProblem, tPl);
    expect(presented.key).toBe("unknown-error");
    expect(presented.title).toBe(
      plMessages.errors.types["unknown-error"].title,
    );
    expect(presented.description).not.toContain("teapot");
    expect(presented.technicalDetails?.type).toBe("future-custom-error");

    const unknownWorker = formatWorkerError("BRAND_NEW_CODE_99", "boom", tPl);
    expect(unknownWorker.key).toBe("unknown-worker-error");
    expect(unknownWorker.title).not.toContain("BRAND_NEW_CODE_99");
    expect(unknownWorker.description).not.toContain("BRAND_NEW_CODE_99");
    expect(unknownWorker.technicalDetails?.code).toBe("BRAND_NEW_CODE_99");
  });

  it("classifies strictly by stable identifiers, never by title or detail text", () => {
    const misleading = new ApiProblemError({
      status: 500,
      type: "about:blank",
      title: "Not Found",
      detail: "Unauthorized forbidden validation failed",
    });
    const presented = formatHumanError(misleading, tEn, {
      operationKind: "write",
    });
    expect(presented.key).toBe("internal-server-error");
    expect(presented.title).toBe(
      enMessages.errors.types["internal-server-error"].title,
    );
    expect(presented.description).not.toContain("Unauthorized");
  });

  it("handles missing correlationId cleanly without undefined fields", () => {
    const err = new ApiProblemError({
      status: 404,
      type: "urn:problem-type:not-found",
      title: "Not Found",
    });
    const presented = formatHumanError(err, tEn);
    expect(presented.technicalDetails).not.toBeNull();
    expect(presented.technicalDetails?.correlationId).toBeUndefined();
    expect(
      Object.hasOwn(presented.technicalDetails ?? {}, "correlationId"),
    ).toBe(false);

    const nonError = formatHumanError("plain failure", tPl);
    expect(nonError.key).toBe("unknown-error");
    expect(nonError.technicalDetails).toBeNull();
  });

  it("formats multiple invalidParams entries with translated labels and reasons", () => {
    const err = new ApiProblemError({
      status: 400,
      type: "urn:problem-type:validation-error",
      title: "Validation Failed",
      detail: "The request body or parameters failed validation on 4 field(s).",
      invalidParams: [
        { name: "body.customerEmail", reason: 'must match format "email"' },
        { name: "items.0.quantity", reason: "must be >= 1" },
        { name: "/password", reason: "must NOT have fewer than 12 characters" },
        {
          name: "customWarehouseCode",
          reason: "must have required property 'x'",
        },
      ],
    });

    const pl = formatHumanError(err, tPl);
    expect(pl.fieldErrors).toHaveLength(4);
    expect(pl.fieldErrors[0]).toMatchObject({
      field: plMessages.errors.fields.customerEmail,
      message: plMessages.errors.validation.formatEmail,
    });
    expect(pl.fieldErrors[1]).toMatchObject({
      field: "Pozycje — Pozycja 1 — Ilość",
      message: "Wartość musi wynosić co najmniej 1.",
    });
    expect(pl.fieldErrors[2]).toMatchObject({
      field: plMessages.errors.fields.password,
      message: "Wpisz co najmniej 12 znaków.",
    });
    expect(pl.fieldErrors[3]).toMatchObject({
      field: "Custom warehouse code",
      message: plMessages.errors.validation.required,
    });

    expect(formatFieldLabel("unknown", tEn)).toBe("Field");
    expect(formatValidationReason("some unknown validator text", tEn)).toBe(
      "Invalid value.",
    );
  });

  it("sanitizes secrets, OAuth codes/states, SQL errors, and stack traces", () => {
    const raw =
      'Failed Bearer super-secret-jwt access_token=abc123 code=oauth999 state=xyz789 SELECT * FROM users WHERE password="secret"\n    at Object.handler (/app/src/index.ts:12:4)';
    const sanitized = sanitizeDiagnosticText(raw);
    expect(sanitized).toBeDefined();
    expect(sanitized).not.toContain("super-secret-jwt");
    expect(sanitized).not.toContain("abc123");
    expect(sanitized).not.toContain("oauth999");
    expect(sanitized).not.toContain("xyz789");
    expect(sanitized).not.toContain("SELECT * FROM users");
    expect(sanitized).not.toContain("/app/src/index.ts");
    expect(sanitized).toContain("[redacted]");

    expect(isSafeDomainDetail('relation "orders" does not exist')).toBe(false);
    expect(isSafeDomainDetail("IntegrationAuthenticationError: expired")).toBe(
      false,
    );
    expect(isSafeDomainDetail("ECONNREFUSED 127.0.0.1:5432")).toBe(false);
    expect(isSafeDomainDetail("Route GET /v1/foo not found.")).toBe(false);
    expect(
      isSafeDomainDetail(
        "This SKU is already assigned to another active product.",
      ),
    ).toBe(true);

    const conflictWithSafeDetail = new ApiProblemError({
      status: 409,
      type: "urn:problem-type:conflict",
      title: "Conflict",
      detail: "This SKU is already assigned to another active product.",
    });
    expect(formatHumanError(conflictWithSafeDetail, tEn).description).toContain(
      "This SKU is already assigned",
    );

    const conflictWithSql = new ApiProblemError({
      status: 409,
      type: "urn:problem-type:conflict",
      title: "Conflict",
      detail: 'duplicate key value violates unique constraint "orders_pkey"',
    });
    const safeConflict = formatHumanError(conflictWithSql, tEn);
    expect(safeConflict.description).not.toContain("orders_pkey");
    expect(safeConflict.technicalDetails?.rawDetail).toContain("orders_pkey");
  });

  it("handles network and timeout failures with operation-aware retry guidance", () => {
    const networkErr = new ApiProblemError({
      status: 0,
      type: "urn:problem-type:network-error",
      title: "Network error",
      isNetworkError: true,
    });
    const timeoutErr = new ApiProblemError({
      status: 504,
      type: "urn:problem-type:gateway-timeout",
      title: "Request timeout",
      isTimeout: true,
    });

    const netRead = formatHumanError(networkErr, tEn, {
      operationKind: "read",
    });
    const netWrite = formatHumanError(networkErr, tEn, {
      operationKind: "write",
    });
    const netDispatch = formatHumanError(networkErr, tEn, {
      operationKind: "dispatch",
    });

    expect(netRead.description).toBe(
      enMessages.errors.types["network-error"].description,
    );
    expect(netWrite.description).toBe(
      enMessages.errors.types["network-error"].writeDescription,
    );
    expect(netDispatch.description).toBe(
      enMessages.errors.types["network-error"].dispatchDescription,
    );
    expect(netRead.description).not.toBe(netWrite.description);
    expect(netWrite.description).not.toBe(netDispatch.description);

    const timeRead = formatHumanError(timeoutErr, tPl, {
      operationKind: "read",
    });
    const timeDispatch = formatHumanError(timeoutErr, tPl, {
      operationKind: "dispatch",
    });
    expect(timeRead.description).not.toBe(timeDispatch.description);
    expect(timeDispatch.description).toContain(
      "Zanim ponowisz próbę".toLowerCase(),
    );
  });
});
