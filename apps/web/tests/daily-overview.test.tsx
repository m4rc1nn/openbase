import { SalesOverview } from "@/features/sales/sales-overview";

import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DailyOverview } from "@/components/openbase/daily-overview";
import { createTestWrapper } from "./test-utils";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DailyOverview", () => {
  it("shows live linked alerts without technical status or navigation tiles", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/v1/orders/dashboard"))
        return Response.json({
          queue: { due: 2, unpaid: 3 },
          asOf: "2026-03-29 12:00",
          comparisons: [],
          accounts: [],
          buckets: [],
          products: [],
        });
      if (url.includes("/v1/products")) {
        return new Response(
          JSON.stringify({
            data: [],
            nextCursor: null,
            summary: {
              nearExpiryProductsCount: 2,
              nearExpiryVariantsCount: 3,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/v1/marketplace-offers")) {
        return new Response(
          JSON.stringify({
            data: [],
            nextCursor: null,
            summary: {
              total: 10,
              linked: 6,
              unlinked: 4,
              syncPending: 0,
              syncFailed: 0,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    render(
      <DailyOverview
        scopes={["orders:read", "products:read", "inventory:write"]}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(
      await screen.findByRole("link", { name: /Due today or overdue/ }),
    ).toBeDefined();
    for (const name of [
      /Unpaid orders/,
      /Unlinked marketplace offers/,
      /Products near expiry/,
    ])
      expect(await screen.findByRole("link", { name })).toBeDefined();
    expect(screen.queryByText("All services operational")).toBeNull();
    // No raw proxy endpoint leaked in operator-facing text
    expect(document.body.textContent).not.toContain("/api/proxy/health/ready");
  });

  it("shows calm all-caught-up state and hides product cards when user lacks products:read", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/v1/orders/dashboard"))
        return Response.json({
          queue: { due: 0, unpaid: 0 },
          asOf: "2026-03-29 12:00",
          comparisons: [],
          accounts: [],
          buckets: [],
          products: [],
        });
      return new Response("{}", { status: 404 });
    });

    render(<DailyOverview scopes={["orders:read"]} />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(await screen.findByText("No data for this period.")).toBeDefined();
    expect(screen.queryByText("Catalog & Stock")).toBeNull();
  });
});

it("shows separate currency totals and bestsellers in Polish", async () => {
  const bucket = {
    account: "a",
    slot: 0,
    previous: false,
    orders: 2,
    gross: 123,
    units: 5,
    unpaid: 30,
    cancelled: 10,
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({
      queue: { due: 0, unpaid: 0 },
      asOf: "2026-12-23 14:25",
      comparisons: [],
      accounts: [{ id: "a", provider: "ALLEGRO", name: "Sklep" }],
      buckets: [
        { ...bucket, currency: "PLN" },
        { ...bucket, currency: "EUR", gross: 44 },
      ],
      products: [
        {
          currency: "PLN",
          sku: "x",
          name: "Kubek",
          units: 5,
          prior: 0,
          gross: 123,
        },
      ],
    }),
  );
  render(<SalesOverview />, { wrapper: createTestWrapper({ locale: "pl" }) });
  expect(await screen.findByText("Kubek")).toBeDefined();
  expect(screen.getAllByText("Miesiąc temu")).toHaveLength(2);
  expect(screen.getByRole("cell", { name: "61,50 PLN" })).toBeDefined();
  expect(screen.getByRole("cell", { name: "22,00 EUR" })).toBeDefined();
});
