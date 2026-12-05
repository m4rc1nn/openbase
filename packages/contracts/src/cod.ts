import { PaymentStatus } from "./orders";

export type CodBlockCode =
  | "UNSUPPORTED_CURRENCY"
  | "CURRENCY_MISMATCH"
  | "UNVERIFIED_COD_AMOUNT"
  | "AMOUNT_DISCREPANCY"
  | "ZERO_OR_NEGATIVE_OUTSTANDING"
  | "INVALID_AMOUNT";

export interface CodAmountBreakdown {
  readonly totalDueMinor: number;
  readonly paidMinor: number;
  readonly codBookedMinor: number;
  readonly deliveryCostMinor: number | null;
  readonly discountMinor: number | null;
  readonly outstandingMinor: number;
}

export type CodResolutionResult =
  | {
      readonly isCod: false;
      readonly status: "NOT_COD";
    }
  | {
      readonly isCod: true;
      readonly status: "RESOLVED";
      readonly amount: number;
      readonly amountMinor: number;
      readonly currency: string;
      readonly breakdown: CodAmountBreakdown;
    }
  | {
      readonly isCod: true;
      readonly status: "BLOCKED";
      readonly code: CodBlockCode;
      readonly currency: string;
      readonly reason: string;
    };

export interface CodResolvableOrder {
  readonly paymentStatus: PaymentStatus | string;
  readonly totalGross: string | number;
  readonly currency: string;
  readonly metadata?: Readonly<Record<string, unknown>> | null;
}

export interface ResolveCodAmountOptions {
  /**
   * When specified, the resolved currency must be included in this allowlist
   * (e.g. ["PLN"] for domestic Polish COD couriers).
   */
  readonly supportedCurrencies?: readonly string[];
}

export interface OrderMarketplaceConflict {
  readonly type: string;
  readonly existingStatus: string;
  readonly incomingStatus: string;
  readonly detectedAt: string | null;
}

export interface OrderCompensationFailure {
  readonly shipmentId: string;
  readonly error: string;
  readonly occurredAt: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeCurrency(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

function parseMoneyToMinorUnits(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return null;
    }
    return Math.round(value * 100);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^-?\d+(?:\.\d{1,4})?$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      return null;
    }
    return Math.round(parsed * 100);
  }
  return null;
}

function parseOptionalMoneyToMinorUnits(
  value: unknown,
):
  | { readonly present: false }
  | { readonly present: true; readonly minor: number | null } {
  if (value === undefined || value === null || value === "") {
    return { present: false };
  }
  return { present: true, minor: parseMoneyToMinorUnits(value) };
}

/**
 * Deterministically resolves the exact Cash-on-Delivery (COD) amount due on
 * delivery. Never blindly falls back to `order.totalGross` when verified
 * settlement details are missing or inconsistent.
 */
export function resolveCodAmountDue(
  order: CodResolvableOrder,
  options: ResolveCodAmountOptions = {},
): CodResolutionResult {
  if (order.paymentStatus !== PaymentStatus.CASH_ON_DELIVERY) {
    return { isCod: false, status: "NOT_COD" };
  }

  const orderCurrency = normalizeCurrency(order.currency);
  if (!orderCurrency) {
    return {
      isCod: true,
      status: "BLOCKED",
      code: "UNSUPPORTED_CURRENCY",
      currency: String(order.currency ?? ""),
      reason:
        "Order currency is missing or invalid; COD amount cannot be determined safely.",
    };
  }

  if (options.supportedCurrencies && options.supportedCurrencies.length > 0) {
    const allowed = options.supportedCurrencies.map((c) =>
      c.trim().toUpperCase(),
    );
    if (!allowed.includes(orderCurrency)) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "UNSUPPORTED_CURRENCY",
        currency: orderCurrency,
        reason: `COD currency '${orderCurrency}' is not supported for this courier (supported: ${allowed.join(", ")}).`,
      };
    }
  }

  const orderTotalGrossMinor = parseMoneyToMinorUnits(order.totalGross);
  if (orderTotalGrossMinor === null || orderTotalGrossMinor < 0) {
    return {
      isCod: true,
      status: "BLOCKED",
      code: "INVALID_AMOUNT",
      currency: orderCurrency,
      reason: "Order totalGross is invalid; COD amount cannot be verified.",
    };
  }

  const metadata = isPlainRecord(order.metadata) ? order.metadata : {};

  // Path 1: Explicit channel-agnostic `metadata.codSettlement` structure.
  const rawSettlement = metadata["codSettlement"];
  if (rawSettlement !== undefined && rawSettlement !== null) {
    if (!isPlainRecord(rawSettlement)) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason:
          "Order COD settlement metadata is malformed; verify the payable COD amount before dispatching.",
      };
    }

    const settlementCurrency = normalizeCurrency(rawSettlement["currency"]);
    if (!settlementCurrency || settlementCurrency !== orderCurrency) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "CURRENCY_MISMATCH",
        currency: orderCurrency,
        reason: `COD settlement currency '${String(rawSettlement["currency"] ?? "")}' does not match order currency '${orderCurrency}'.`,
      };
    }

    const totalDueMinor = parseMoneyToMinorUnits(rawSettlement["totalDue"]);
    if (totalDueMinor === null || totalDueMinor < 0) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason:
          "COD settlement totalDue is missing or invalid; verify the payable COD amount before dispatching.",
      };
    }

    const paidParsed = parseOptionalMoneyToMinorUnits(
      rawSettlement["paidAmount"],
    );
    if (
      paidParsed.present &&
      (paidParsed.minor === null || paidParsed.minor < 0)
    ) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason: "COD settlement paidAmount is invalid.",
      };
    }
    const paidMinor = paidParsed.present ? (paidParsed.minor ?? 0) : 0;

    const codBookedParsed = parseOptionalMoneyToMinorUnits(
      rawSettlement["codBookedAmount"],
    );
    if (
      codBookedParsed.present &&
      (codBookedParsed.minor === null || codBookedParsed.minor < 0)
    ) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason: "COD settlement codBookedAmount is invalid.",
      };
    }
    const codBookedMinor = codBookedParsed.present
      ? (codBookedParsed.minor ?? 0)
      : 0;

    const shippingParsed = parseOptionalMoneyToMinorUnits(
      rawSettlement["shippingCost"],
    );
    if (
      shippingParsed.present &&
      (shippingParsed.minor === null || shippingParsed.minor < 0)
    ) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason: "COD settlement shippingCost is invalid.",
      };
    }

    const discountParsed = parseOptionalMoneyToMinorUnits(
      rawSettlement["discountAmount"],
    );
    if (
      discountParsed.present &&
      (discountParsed.minor === null || discountParsed.minor < 0)
    ) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason: "COD settlement discountAmount is invalid.",
      };
    }

    if (Math.abs(totalDueMinor - orderTotalGrossMinor) > 1) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "AMOUNT_DISCREPANCY",
        currency: orderCurrency,
        reason: `Order total (${(orderTotalGrossMinor / 100).toFixed(2)} ${orderCurrency}) does not match COD settlement total (${(totalDueMinor / 100).toFixed(2)} ${orderCurrency}).`,
      };
    }

    const outstandingMinor = totalDueMinor - paidMinor - codBookedMinor;
    if (outstandingMinor <= 0) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "ZERO_OR_NEGATIVE_OUTSTANDING",
        currency: orderCurrency,
        reason:
          "Calculated COD amount due on delivery is 0.00 or less after subtracting recorded payments. Verify payment status before dispatching.",
      };
    }

    return {
      isCod: true,
      status: "RESOLVED",
      amount: outstandingMinor / 100,
      amountMinor: outstandingMinor,
      currency: orderCurrency,
      breakdown: {
        totalDueMinor,
        paidMinor,
        codBookedMinor,
        deliveryCostMinor: shippingParsed.present ? shippingParsed.minor : null,
        discountMinor: discountParsed.present ? discountParsed.minor : null,
        outstandingMinor,
      },
    };
  }

  // Path 2: Allegro checkout-form settlement metadata (`allegroTotalToPayAmount`,
  // which already accounts for items, delivery cost, and discounts/vouchers).
  const rawAllegroTotal = metadata["allegroTotalToPayAmount"];
  if (rawAllegroTotal !== undefined && rawAllegroTotal !== null) {
    const allegroTotalMinor = parseMoneyToMinorUnits(rawAllegroTotal);
    if (allegroTotalMinor === null || allegroTotalMinor < 0) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason:
          "Allegro totalToPay amount is invalid; COD amount cannot be determined safely.",
      };
    }

    const currencyFields: ReadonlyArray<readonly [string, unknown]> = [
      ["allegroTotalToPayCurrency", metadata["allegroTotalToPayCurrency"]],
      ["allegroDeliveryCostCurrency", metadata["allegroDeliveryCostCurrency"]],
      ["allegroPaidCurrency", metadata["allegroPaidCurrency"]],
      ["allegroCodBookedCurrency", metadata["allegroCodBookedCurrency"]],
    ];

    for (const [fieldName, rawCurrency] of currencyFields) {
      if (
        rawCurrency === undefined ||
        rawCurrency === null ||
        rawCurrency === ""
      ) {
        continue;
      }
      const parsedCurrency = normalizeCurrency(rawCurrency);
      if (!parsedCurrency || parsedCurrency !== orderCurrency) {
        return {
          isCod: true,
          status: "BLOCKED",
          code: "CURRENCY_MISMATCH",
          currency: orderCurrency,
          reason: `Payment currency mismatch in '${fieldName}' (${String(rawCurrency)}) vs order currency '${orderCurrency}'.`,
        };
      }
    }

    if (Math.abs(allegroTotalMinor - orderTotalGrossMinor) > 1) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "AMOUNT_DISCREPANCY",
        currency: orderCurrency,
        reason: `Order total (${(orderTotalGrossMinor / 100).toFixed(2)} ${orderCurrency}) does not match marketplace totalToPay (${(allegroTotalMinor / 100).toFixed(2)} ${orderCurrency}).`,
      };
    }

    const paidParsed = parseOptionalMoneyToMinorUnits(
      metadata["allegroPaidAmount"],
    );
    if (
      paidParsed.present &&
      (paidParsed.minor === null || paidParsed.minor < 0)
    ) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason: "Allegro paidAmount metadata is invalid.",
      };
    }
    const paidMinor = paidParsed.present ? (paidParsed.minor ?? 0) : 0;

    const codBookedParsed = parseOptionalMoneyToMinorUnits(
      metadata["allegroCodBookedAmount"],
    );
    if (
      codBookedParsed.present &&
      (codBookedParsed.minor === null || codBookedParsed.minor < 0)
    ) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason: "Allegro codBookedAmount metadata is invalid.",
      };
    }
    const codBookedMinor = codBookedParsed.present
      ? (codBookedParsed.minor ?? 0)
      : 0;

    const deliveryParsed = parseOptionalMoneyToMinorUnits(
      metadata["allegroDeliveryCostAmount"],
    );
    if (
      deliveryParsed.present &&
      (deliveryParsed.minor === null || deliveryParsed.minor < 0)
    ) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "INVALID_AMOUNT",
        currency: orderCurrency,
        reason: "Allegro delivery cost metadata is invalid.",
      };
    }

    const outstandingMinor = allegroTotalMinor - paidMinor - codBookedMinor;
    if (outstandingMinor <= 0) {
      return {
        isCod: true,
        status: "BLOCKED",
        code: "ZERO_OR_NEGATIVE_OUTSTANDING",
        currency: orderCurrency,
        reason:
          "Calculated COD amount due on delivery is 0.00 or less after subtracting recorded payments. Verify payment status before dispatching.",
      };
    }

    return {
      isCod: true,
      status: "RESOLVED",
      amount: outstandingMinor / 100,
      amountMinor: outstandingMinor,
      currency: orderCurrency,
      breakdown: {
        totalDueMinor: allegroTotalMinor,
        paidMinor,
        codBookedMinor,
        deliveryCostMinor: deliveryParsed.present ? deliveryParsed.minor : null,
        discountMinor: null,
        outstandingMinor,
      },
    };
  }

  // Never blindly fall back to `order.totalGross` without verified settlement breakdown.
  return {
    isCod: true,
    status: "BLOCKED",
    code: "UNVERIFIED_COD_AMOUNT",
    currency: orderCurrency,
    reason:
      "Verified COD settlement breakdown (shipping, discounts, and partial payments) is missing for this order. Re-sync the order or verify the exact COD amount before creating a shipment.",
  };
}

export function parseOrderMarketplaceConflict(
  metadata: unknown,
): OrderMarketplaceConflict | null {
  if (!isPlainRecord(metadata)) {
    return null;
  }
  const raw = metadata["marketplaceConflict"];
  if (!isPlainRecord(raw)) {
    return null;
  }
  const type = typeof raw["type"] === "string" ? raw["type"] : null;
  const existingStatus =
    typeof raw["existingStatus"] === "string" ? raw["existingStatus"] : null;
  const incomingStatus =
    typeof raw["incomingStatus"] === "string" ? raw["incomingStatus"] : null;
  if (!type || !existingStatus || !incomingStatus) {
    return null;
  }
  return {
    type,
    existingStatus,
    incomingStatus,
    detectedAt:
      typeof raw["detectedAt"] === "string" ? raw["detectedAt"] : null,
  };
}

export function parseOrderCompensationFailure(
  metadata: unknown,
): OrderCompensationFailure | null {
  if (!isPlainRecord(metadata)) {
    return null;
  }
  const raw = metadata["compensationFailure"];
  if (!isPlainRecord(raw)) {
    return null;
  }
  const shipmentId =
    typeof raw["shipmentId"] === "string" ? raw["shipmentId"] : null;
  const error = typeof raw["error"] === "string" ? raw["error"] : null;
  if (!shipmentId || !error) {
    return null;
  }
  return {
    shipmentId,
    error,
    occurredAt:
      typeof raw["occurredAt"] === "string" ? raw["occurredAt"] : null,
  };
}
