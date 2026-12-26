import { createHash } from "node:crypto";
import type { StockAdjustmentRequest } from "@openbase/contracts";
import type { DbClient } from "../client";

export type DbExecutor = Pick<
  DbClient,
  "select" | "insert" | "update" | "delete" | "execute"
>;

export type InventoryDomainErrorCode =
  | "VARIANT_NOT_FOUND"
  | "STOCK_VERSION_CONFLICT"
  | "INSUFFICIENT_PHYSICAL_STOCK"
  | "NEGATIVE_ON_HAND"
  | "INVALID_ADJUSTMENT_DELTA"
  | "INVALID_EXPIRY_DATE"
  | "IDEMPOTENCY_KEY_REUSED"
  | "BUNDLE_STOCK_IS_COMPUTED";

export class InventoryDomainError extends Error {
  readonly code: InventoryDomainErrorCode;

  constructor(code: InventoryDomainErrorCode, message: string) {
    super(message);
    this.name = "InventoryDomainError";
    this.code = code;
  }
}

export interface InventoryOrderLineInput {
  orderItemId: string;
  sku: string;
  ean?: string | null;
  externalOfferId?: string | null;
  quantity: number;
}

export interface OrderInventoryWarning {
  type:
    | "AMBIGUOUS_EAN"
    | "AMBIGUOUS_SKU"
    | "INVALID_OFFER_LINK"
    | "UNMATCHED_SKU"
    | "INSUFFICIENT_STOCK";
  orderItemId: string;
  sku: string;
  ean?: string | null;
  externalOfferId?: string | null;
  variantId?: string;
  requestedQuantity: number;
  shortageQuantity?: number;
  message: string;
}

export function hashStockAdjustmentRequest(
  input: StockAdjustmentRequest,
): string {
  const canonical =
    input.mode === "SET"
      ? {
          mode: input.mode,
          variantId: input.variantId,
          quantity: input.quantity,
          expectedStockVersion: input.expectedStockVersion,
          safetyStock: input.safetyStock ?? null,
          ...(input.minStockAlert !== undefined
            ? { minStockAlert: input.minStockAlert }
            : {}),
          expiresAt: input.expiresAt ?? null,
          reason: input.reason,
        }
      : {
          mode: input.mode,
          variantId: input.variantId,
          movementType: input.movementType,
          delta: input.delta,
          expiresAt: input.expiresAt ?? null,
          reason: input.reason,
        };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
