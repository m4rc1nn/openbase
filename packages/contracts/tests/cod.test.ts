import { describe, expect, it } from "vitest";
import {
  PaymentStatus,
  parseOrderCompensationFailure,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
} from "../src/index";

describe("resolveCodAmountDue", () => {
  it("returns NOT_COD for prepaid orders", () => {
    const result = resolveCodAmountDue({
      paymentStatus: PaymentStatus.PAID,
      totalGross: "149.90",
      currency: "PLN",
      metadata: {},
    });
    expect(result).toEqual({ isCod: false, status: "NOT_COD" });
  });

  it("blocks when verified COD settlement metadata is missing instead of blindly using totalGross", () => {
    const result = resolveCodAmountDue({
      paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
      totalGross: "149.90",
      currency: "PLN",
      metadata: {},
    });
    expect(result.status).toBe("BLOCKED");
    if (result.status === "BLOCKED") {
      expect(result.code).toBe("UNVERIFIED_COD_AMOUNT");
    }
  });

  it("resolves Allegro COD amount accounting for delivery cost, discounts, and partial upfront payments", () => {
    const result = resolveCodAmountDue(
      {
        paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
        totalGross: "165.80",
        currency: "PLN",
        metadata: {
          allegroTotalToPayAmount: "165.80",
          allegroTotalToPayCurrency: "PLN",
          allegroDeliveryCostAmount: "15.90",
          allegroDeliveryCostCurrency: "PLN",
          allegroPaidAmount: "20.00",
          allegroPaidCurrency: "PLN",
        },
      },
      { supportedCurrencies: ["PLN"] },
    );

    expect(result.status).toBe("RESOLVED");
    if (result.status === "RESOLVED") {
      expect(result.amount).toBe(145.8);
      expect(result.amountMinor).toBe(14580);
      expect(result.currency).toBe("PLN");
      expect(result.breakdown.deliveryCostMinor).toBe(1590);
      expect(result.breakdown.paidMinor).toBe(2000);
    }
  });

  it("resolves generic codSettlement metadata and blocks on totalGross discrepancy", () => {
    const ok = resolveCodAmountDue({
      paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
      totalGross: "120.00",
      currency: "PLN",
      metadata: {
        codSettlement: {
          totalDue: "120.00",
          shippingCost: "14.99",
          discountAmount: "10.00",
          paidAmount: "0.00",
          currency: "PLN",
        },
      },
    });
    expect(ok.status).toBe("RESOLVED");
    if (ok.status === "RESOLVED") {
      expect(ok.amount).toBe(120);
      expect(ok.breakdown.discountMinor).toBe(1000);
    }

    const mismatch = resolveCodAmountDue({
      paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
      totalGross: "120.00",
      currency: "PLN",
      metadata: {
        codSettlement: {
          totalDue: "135.00",
          currency: "PLN",
        },
      },
    });
    expect(mismatch.status).toBe("BLOCKED");
    if (mismatch.status === "BLOCKED") {
      expect(mismatch.code).toBe("AMOUNT_DISCREPANCY");
    }
  });

  it("blocks on unsupported currency, currency mismatch, or zero outstanding amount", () => {
    const unsupported = resolveCodAmountDue(
      {
        paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
        totalGross: "50.00",
        currency: "EUR",
        metadata: {
          allegroTotalToPayAmount: "50.00",
          allegroTotalToPayCurrency: "EUR",
        },
      },
      { supportedCurrencies: ["PLN"] },
    );
    expect(unsupported.status).toBe("BLOCKED");
    if (unsupported.status === "BLOCKED") {
      expect(unsupported.code).toBe("UNSUPPORTED_CURRENCY");
    }

    const currencyMismatch = resolveCodAmountDue({
      paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
      totalGross: "50.00",
      currency: "PLN",
      metadata: {
        allegroTotalToPayAmount: "50.00",
        allegroTotalToPayCurrency: "EUR",
      },
    });
    expect(currencyMismatch.status).toBe("BLOCKED");
    if (currencyMismatch.status === "BLOCKED") {
      expect(currencyMismatch.code).toBe("CURRENCY_MISMATCH");
    }

    const fullyPaid = resolveCodAmountDue({
      paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
      totalGross: "50.00",
      currency: "PLN",
      metadata: {
        allegroTotalToPayAmount: "50.00",
        allegroTotalToPayCurrency: "PLN",
        allegroPaidAmount: "50.00",
        allegroPaidCurrency: "PLN",
      },
    });
    expect(fullyPaid.status).toBe("BLOCKED");
    if (fullyPaid.status === "BLOCKED") {
      expect(fullyPaid.code).toBe("ZERO_OR_NEGATIVE_OUTSTANDING");
    }
  });
});

describe("order alert metadata parsers", () => {
  it("parses marketplaceConflict and compensationFailure safely", () => {
    expect(
      parseOrderMarketplaceConflict({
        marketplaceConflict: {
          type: "MARKETPLACE_CANCELLATION_CONFLICT",
          existingStatus: "PACKED",
          incomingStatus: "CANCELLED",
          detectedAt: "2026-12-05T10:00:00.000Z",
        },
      }),
    ).toEqual({
      type: "MARKETPLACE_CANCELLATION_CONFLICT",
      existingStatus: "PACKED",
      incomingStatus: "CANCELLED",
      detectedAt: "2026-12-05T10:00:00.000Z",
    });

    expect(
      parseOrderCompensationFailure({
        compensationFailure: {
          shipmentId: "ship-999",
          error: "Courier API timeout",
          occurredAt: "2026-12-05T10:05:00.000Z",
        },
      }),
    ).toEqual({
      shipmentId: "ship-999",
      error: "Courier API timeout",
      occurredAt: "2026-12-05T10:05:00.000Z",
    });

    expect(parseOrderMarketplaceConflict({})).toBeNull();
    expect(parseOrderCompensationFailure(null)).toBeNull();
  });
});
