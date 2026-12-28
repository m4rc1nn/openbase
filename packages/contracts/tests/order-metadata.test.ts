import { describe, expect, it } from "vitest";
import { extractOrderOperationalSignals } from "../src/order-metadata";

describe("extractOrderOperationalSignals", () => {
  it("extracts buyer login, delivery method, buyer message, invoice request, and dispatch deadline", () => {
    const signals = extractOrderOperationalSignals({
      invoiceAddress: {
        name: "Jan Kowalski",
        street: "Prosta",
        buildingNumber: "1",
        postalCode: "00-850",
        city: "Warszawa",
        countryCode: "PL",
      },
      metadata: {
        buyerLogin: "jan_kupujacy",
        deliveryMethod: "Allegro Paczkomat InPost",
        pickupPointName: "Paczkomat WAW01M",
        buyerMessage: "  Proszę o szybką wysyłkę  ",
        dispatchDeadline: "2026-12-06T12:00:00+01:00",
      },
    });

    expect(signals).toEqual({
      buyerLogin: "jan_kupujacy",
      deliveryMethod: "Allegro Paczkomat InPost",
      pickupPointName: "Paczkomat WAW01M",
      buyerMessage: "Proszę o szybką wysyłkę",
      hasBuyerMessage: true,
      hasInvoiceRequest: true,
      dispatchDeadline: "2026-12-06T11:00:00.000Z",
      deliveryCostAmount: null,
      deliveryCostCurrency: null,
    });
  });

  it("detects invoiceRequired flag even when invoiceAddress is null and ignores blank values", () => {
    const signals = extractOrderOperationalSignals({
      invoiceAddress: null,
      metadata: {
        invoiceRequired: true,
        buyerMessage: "   ",
        dispatchDeadline: "not-a-date",
      },
    });

    expect(signals).toEqual({
      buyerLogin: null,
      deliveryMethod: null,
      pickupPointName: null,
      buyerMessage: null,
      hasBuyerMessage: false,
      hasInvoiceRequest: true,
      dispatchDeadline: null,
      deliveryCostAmount: null,
      deliveryCostCurrency: null,
    });
  });
});
