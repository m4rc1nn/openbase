import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DailyOverview } from "@/components/openbase/daily-overview";
import { createTestWrapper } from "./test-utils";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DailyOverview", () => {
  it("renders a single consolidated fulfillment card and actionable attention links without duplicating sidebar or infra sections", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/v1/orders")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "ord-1",
                status: OrderStatus.PAID,
                paymentStatus: PaymentStatus.PAID,
                dispatchDeadline: new Date().toISOString(),
              },
              {
                id: "ord-2",
                status: OrderStatus.PACKED,
                paymentStatus: PaymentStatus.PAID,
                dispatchDeadline: null,
              },
            ],
            nextCursor: null,
            counts: {
              all: 10,
              toShip: 2,
              unpaid: 3,
              dispatched: 4,
              delivered: 1,
              cancelledReturned: 0,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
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

    expect(await screen.findByText("1 due today")).toBeDefined();
    expect(screen.getByText("1 to pack · 1 packed")).toBeDefined();
    expect(
      screen.getByRole("link", { name: /start packing/i }).getAttribute("href"),
    ).toBe("/packing");
    expect(
      screen.getByRole("link", { name: /orders list/i }).getAttribute("href"),
    ).toBe("/orders?statusGroup=TO_SHIP");
    expect(screen.getByText("Unpaid orders")).toBeDefined();
    expect(screen.getByText("Unlinked marketplace offers")).toBeDefined();
    expect(screen.getByText("Products near expiry")).toBeDefined();
    expect(screen.queryByText("Catalog & Stock")).toBeNull();
    expect(screen.queryByText("Everything is working")).toBeNull();
    expect(document.body.textContent).not.toContain("/api/proxy/health/ready");
  });

  it("shows calm all-caught-up state when user lacks products:read", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/v1/orders")) {
        return new Response(
          JSON.stringify({
            data: [],
            nextCursor: null,
            counts: {
              all: 0,
              toShip: 0,
              unpaid: 0,
              dispatched: 0,
              delivered: 0,
              cancelledReturned: 0,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    render(<DailyOverview scopes={["orders:read"]} />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(
      await screen.findByText("All caught up — no pending alerts."),
    ).toBeDefined();
    expect(screen.queryByText("Catalog & Stock")).toBeNull();
  });
});
