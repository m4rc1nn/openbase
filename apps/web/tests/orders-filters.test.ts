import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import { describe, expect, it } from "vitest";
import {
  buildOrdersUrl,
  hasActiveOrderFilters,
  parseOrdersSearchParams,
  serializeOrderFiltersKey,
} from "@/features/orders/filters";
import { formatMoney } from "@/lib/formatters";

describe("Orders URL filters and formatters", () => {
  it("parses valid URL params including date range and ignores unknown enum values", () => {
    const params = new URLSearchParams(
      "status=PAID&paymentStatus=UNPAID&integrationId=int-1&search=%20EXT-42%20&createdFrom=2026-11-01&createdTo=2026-11-28&orderId=ord-99",
    );
    const parsed = parseOrdersSearchParams(params);

    expect(parsed).toEqual({
      filters: {
        status: OrderStatus.PAID,
        paymentStatus: PaymentStatus.UNPAID,
        integrationId: "int-1",
        search: "EXT-42",
        createdFrom: "2026-11-01",
        createdTo: "2026-11-28",
      },
      orderId: "ord-99",
    });
    expect(hasActiveOrderFilters(parsed.filters)).toBe(true);

    const invalid = parseOrdersSearchParams(
      new URLSearchParams("status=BOGUS&paymentStatus=NOPE"),
    );
    expect(invalid).toEqual({ filters: {}, orderId: null });
    expect(hasActiveOrderFilters(invalid.filters)).toBe(false);

    const cod = parseOrdersSearchParams(
      new URLSearchParams("paymentStatus=CASH_ON_DELIVERY"),
    );
    expect(cod).toEqual({
      filters: { paymentStatus: PaymentStatus.CASH_ON_DELIVERY },
      orderId: null,
    });
  });

  it("preserves unrelated query parameters when patching filters or orderId", () => {
    const current = new URLSearchParams("status=NEW&tab=inbox&orderId=ord-1");

    expect(buildOrdersUrl("/orders", current, { orderId: null })).toBe(
      "/orders?status=NEW&tab=inbox",
    );
    expect(
      buildOrdersUrl("/orders", current, {
        status: OrderStatus.PACKED,
        search: "kowalski",
      }),
    ).toBe("/orders?status=PACKED&tab=inbox&orderId=ord-1&search=kowalski");
    expect(
      buildOrdersUrl("/orders", new URLSearchParams("status=NEW"), {
        status: null,
      }),
    ).toBe("/orders");
  });

  it("produces stable filter keys for selection resets", () => {
    expect(
      serializeOrderFiltersKey({ status: OrderStatus.NEW, search: "abc" }),
    ).toBe(
      serializeOrderFiltersKey({ search: "abc", status: OrderStatus.NEW }),
    );
  });

  it("formats currency amounts with actual order currency and falls back safely", () => {
    expect(formatMoney("199.99", "PLN")).toContain("199");
    expect(formatMoney("49.50", "EUR")).toContain("49");
    expect(formatMoney("12.5", "INVALID_CODE")).toBe("12.50 INVALID_CODE");
  });
});
