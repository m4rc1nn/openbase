import { createHash } from "node:crypto";
import {
  DeliveryStatus,
  isValidIsoCalendarDate,
  type CreateDeliveryRequest,
  type ReceiveDeliveryRequest,
} from "@openbase/contracts";
import { deliveries, sql } from "@openbase/database";
import { UnprocessableEntityError } from "../../lib/errors/domain-errors";

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PREFILL_IDS = 100;
export const MAX_PREVIEW_ITEMS = 4;
const OMITTED_RECEIVED_AT_MARKER = "__OMITTED__";

export const effectiveDeliveryDateSql = sql<Date>`COALESCE(${deliveries.receivedAt}, ${deliveries.plannedAt}, ${deliveries.createdAt})`;

export interface DeliveryCursorPayload {
  readonly receivedAt: string;
  readonly id: string;
}

export function encodeDeliveryCursor(payload: DeliveryCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeDeliveryCursor(
  cursor: string,
): DeliveryCursorPayload | null {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    );
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "receivedAt" in parsed &&
      "id" in parsed &&
      typeof parsed.receivedAt === "string" &&
      typeof parsed.id === "string" &&
      UUID_PATTERN.test(parsed.id) &&
      !Number.isNaN(Date.parse(parsed.receivedAt))
    ) {
      return { receivedAt: parsed.receivedAt, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeOptionalText(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeCurrency(value: string | undefined): string {
  const trimmed = value?.trim().toUpperCase();
  return trimmed && trimmed.length >= 3 ? trimmed : "PLN";
}

export function formatPriceNumeric(
  value: number | null | undefined,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!Number.isFinite(value) || value < 0) {
    throw new UnprocessableEntityError(
      "Unit purchase price must be a non-negative number.",
    );
  }
  return value.toFixed(2);
}

function priceToCents(price: string): number | null {
  const num = Number(price);
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  return Math.round(num * 100);
}

export function computeDeliveryPurchaseTotal(
  items: ReadonlyArray<{
    readonly quantity: number;
    readonly unitPurchasePriceGross: string | null;
    readonly currency: string;
  }>,
): { totalPurchaseGross: string | null; currency: string | null } {
  let hasPriced = false;
  let totalCents = 0;
  let detectedCurrency: string | null = null;
  let mixedCurrency = false;

  for (const item of items) {
    if (item.unitPurchasePriceGross === null) {
      continue;
    }
    const cents = priceToCents(item.unitPurchasePriceGross);
    if (cents === null) {
      continue;
    }
    hasPriced = true;
    const cur = item.currency.toUpperCase();
    if (detectedCurrency === null) {
      detectedCurrency = cur;
    } else if (detectedCurrency !== cur) {
      mixedCurrency = true;
    }
    totalCents += cents * item.quantity;
  }

  if (!hasPriced || mixedCurrency || detectedCurrency === null) {
    return {
      totalPurchaseGross: null,
      currency: mixedCurrency ? null : detectedCurrency,
    };
  }

  return {
    totalPurchaseGross: (totalCents / 100).toFixed(2),
    currency: detectedCurrency,
  };
}

export function computeCreateRequestHash(input: CreateDeliveryRequest): string {
  const canonical = {
    status: input.status ?? DeliveryStatus.RECEIVED,
    supplierName: normalizeOptionalText(input.supplierName),
    externalDocumentNumber: normalizeOptionalText(input.externalDocumentNumber),
    plannedAt: input.plannedAt ? new Date(input.plannedAt).toISOString() : null,
    receivedAt: input.receivedAt
      ? new Date(input.receivedAt).toISOString()
      : OMITTED_RECEIVED_AT_MARKER,
    notes: normalizeOptionalText(input.notes),
    updateVariantPurchasePrices: input.updateVariantPurchasePrices !== false,
    items: input.items.map((item) => ({
      variantId: item.variantId,
      quantity: item.quantity,
      expiresAt: item.expiresAt ?? null,
      unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
      currency: normalizeCurrency(item.currency),
    })),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function computeLegacyCreateRequestHash(
  input: CreateDeliveryRequest,
): string | null {
  if ((input.status ?? DeliveryStatus.RECEIVED) !== DeliveryStatus.RECEIVED) {
    return null;
  }
  if (input.plannedAt !== undefined && input.plannedAt !== null) {
    return null;
  }
  const canonical = {
    supplierName: normalizeOptionalText(input.supplierName),
    externalDocumentNumber: normalizeOptionalText(input.externalDocumentNumber),
    receivedAt: input.receivedAt
      ? new Date(input.receivedAt).toISOString()
      : OMITTED_RECEIVED_AT_MARKER,
    notes: normalizeOptionalText(input.notes),
    updateVariantPurchasePrices: input.updateVariantPurchasePrices !== false,
    items: input.items.map((item) => ({
      variantId: item.variantId,
      quantity: item.quantity,
      expiresAt: item.expiresAt ?? null,
      unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
      currency: normalizeCurrency(item.currency),
    })),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function computeReceiveRequestHash(
  deliveryId: string,
  input: ReceiveDeliveryRequest,
): string {
  const canonical = {
    deliveryId,
    expectedUpdatedAt: new Date(input.expectedUpdatedAt).toISOString(),
    supplierName:
      input.supplierName !== undefined
        ? normalizeOptionalText(input.supplierName)
        : OMITTED_RECEIVED_AT_MARKER,
    externalDocumentNumber:
      input.externalDocumentNumber !== undefined
        ? normalizeOptionalText(input.externalDocumentNumber)
        : OMITTED_RECEIVED_AT_MARKER,
    receivedAt: input.receivedAt
      ? new Date(input.receivedAt).toISOString()
      : OMITTED_RECEIVED_AT_MARKER,
    notes:
      input.notes !== undefined
        ? normalizeOptionalText(input.notes)
        : OMITTED_RECEIVED_AT_MARKER,
    updateVariantPurchasePrices: input.updateVariantPurchasePrices !== false,
    splitRemainingToDraft: Boolean(input.splitRemainingToDraft),
    items: input.items.map((item) => ({
      id: item.id ?? null,
      variantId: item.variantId,
      quantity: item.quantity,
      expiresAt: item.expiresAt ?? null,
      unitPurchasePriceGross: formatPriceNumeric(item.unitPurchasePriceGross),
      currency: item.currency ? normalizeCurrency(item.currency) : null,
    })),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function parseUuidList(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  const unique = new Set<string>();
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    if (!UUID_PATTERN.test(trimmed)) {
      throw new UnprocessableEntityError(`Invalid UUID '${trimmed}'.`);
    }
    unique.add(trimmed);
  }
  if (unique.size > MAX_PREFILL_IDS) {
    throw new UnprocessableEntityError(
      `At most ${MAX_PREFILL_IDS} IDs can be prefilled at once.`,
    );
  }
  return Array.from(unique);
}

export function validateExpiresAt(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (!isValidIsoCalendarDate(trimmed)) {
    throw new UnprocessableEntityError(
      `Invalid expiry date '${trimmed}'. Expected YYYY-MM-DD.`,
    );
  }
  return trimmed;
}
