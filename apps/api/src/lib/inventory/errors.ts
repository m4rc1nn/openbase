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
      case "LOT_NOT_FOUND":
        throw new NotFoundError(err.message);
      case "STOCK_VERSION_CONFLICT":
      case "INSUFFICIENT_PHYSICAL_STOCK":
      case "INSUFFICIENT_LOT_STOCK":
        throw new ConflictError(err.message);
      case "NEGATIVE_ON_HAND":
      case "INVALID_ADJUSTMENT_DELTA":
      case "INVALID_EXPIRY_DATE":
      case "IDEMPOTENCY_KEY_REUSED":
      case "BUNDLE_STOCK_IS_COMPUTED":
        throw new UnprocessableEntityError(err.message);
    }
  }
  throw err;
}

export { isPgUniqueViolation } from "@openbase/database";
