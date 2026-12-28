import type { OrderMetadata } from "./order-metadata";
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
  readonly paymentStatus: PaymentStatus;
  readonly totalGross: string | number;
  readonly currency: string;
  readonly metadata?: OrderMetadata | null;
}

export interface ResolveCodAmountOptions {
  /**
   * When specified, the resolved currency must be included in this allowlist
   * (e.g. ["PLN"] for domestic Polish COD couriers).
   */
  readonly supportedCurrencies?: readonly string[];
}

function normalizeCurrency(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

function parseMoneyToMinorUnits(
  value: string | number | null | undefined,
): number | null {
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
  value: string | number | null | undefined,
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
 * delivery from canonical `metadata.codSettlement`. Never blindly falls back
 * to `order.totalGross` when verified settlement details are missing or inconsistent.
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
      currency: order.currency,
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

  const settlement = order.metadata?.codSettlement;
  if (!settlement) {
    return {
      isCod: true,
      status: "BLOCKED",
      code: "UNVERIFIED_COD_AMOUNT",
      currency: orderCurrency,
      reason:
        "Verified COD settlement breakdown (shipping, discounts, and partial payments) is missing for this order. Re-sync the order or verify the exact COD amount before creating a shipment.",
    };
  }

  const settlementCurrency = normalizeCurrency(settlement.currency);
  if (!settlementCurrency || settlementCurrency !== orderCurrency) {
    return {
      isCod: true,
      status: "BLOCKED",
      code: "CURRENCY_MISMATCH",
      currency: orderCurrency,
      reason: `COD settlement currency '${settlement.currency}' does not match order currency '${orderCurrency}'.`,
    };
  }

  const totalDueMinor = parseMoneyToMinorUnits(settlement.totalDue);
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

  const paidParsed = parseOptionalMoneyToMinorUnits(settlement.paidAmount);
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
    settlement.codBookedAmount,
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
    settlement.shippingCost,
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
    settlement.discountAmount,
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
