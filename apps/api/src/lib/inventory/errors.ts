import { InventoryDomainError } from "@openbase/database";
import {
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from "../errors/domain-errors";

export function mapInventoryDomainError(err: unknown): never {
  if (err instanceof InventoryDomainError) {
    switch (err.code) {
      case "WAREHOUSE_NOT_FOUND":
      case "VARIANT_NOT_FOUND":
        throw new NotFoundError(err.message);
      case "STOCK_VERSION_CONFLICT":
      case "INSUFFICIENT_PHYSICAL_STOCK":
      case "WAREHOUSE_HAS_ACTIVE_RESERVATIONS":
        throw new ConflictError(err.message);
      case "NEGATIVE_ON_HAND":
      case "INVALID_ADJUSTMENT_DELTA":
      case "IDEMPOTENCY_KEY_REUSED":
      case "DEFAULT_WAREHOUSE_PROTECTED":
        throw new UnprocessableEntityError(err.message);
    }
  }
  throw err;
}

export function isPgUniqueViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const code = "code" in err ? err.code : undefined;
  return code === "23505";
}
