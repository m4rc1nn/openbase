import { InventoryDomainError } from "@openbase/database";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../errors/domain-errors";

export function mapInventoryDomainError(err: unknown): never {
  if (err instanceof InventoryDomainError) {
    switch (err.code) {
      case "VARIANT_NOT_FOUND":
        throw new NotFoundError(err.message);
      case "STOCK_VERSION_CONFLICT":
      case "INSUFFICIENT_PHYSICAL_STOCK":
        throw new ConflictError(err.message);
      case "NEGATIVE_ON_HAND":
      case "INVALID_ADJUSTMENT_DELTA":
      case "INVALID_EXPIRY_DATE":
      case "IDEMPOTENCY_KEY_REUSED":
        throw new UnprocessableEntityError(err.message);
    }
  }
  throw err;
}

export function isPgUniqueViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  if ("code" in err && err.code === "23505") {
    return true;
  }
  if (
    "cause" in err &&
    typeof err.cause === "object" &&
    err.cause !== null &&
    "code" in err.cause &&
    err.cause.code === "23505"
  ) {
    return true;
  }
  return false;
}
