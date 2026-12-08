/**
 * PostgreSQL SQLSTATE error codes used for concurrency & constraint handling.
 */
export const PG_ERROR_CODES = {
  UNIQUE_VIOLATION: "23505",
  DEADLOCK_DETECTED: "40P01",
  SERIALIZATION_FAILURE: "40001",
} as const;

export function getPgErrorCode(err: unknown): string | null {
  if (typeof err !== "object" || err === null) {
    return null;
  }
  if ("code" in err && typeof err.code === "string") {
    return err.code;
  }
  if (
    "cause" in err &&
    typeof err.cause === "object" &&
    err.cause !== null &&
    "code" in err.cause &&
    typeof err.cause.code === "string"
  ) {
    return err.cause.code;
  }
  return null;
}

export function isPgErrorCode(err: unknown, code: string): boolean {
  return getPgErrorCode(err) === code;
}

export function isPgUniqueViolation(err: unknown): boolean {
  return isPgErrorCode(err, PG_ERROR_CODES.UNIQUE_VIOLATION);
}
