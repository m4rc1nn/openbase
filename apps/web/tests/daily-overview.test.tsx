import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DailyOverview } from "@/components/openbase/daily-overview";
import type { NavItem } from "@/components/layout/navigation";
import { createTestWrapper } from "./test-utils";

const CATALOG_ITEMS: readonly NavItem[] = [
  { key: "products", href: "/products", icon: "products" },
  { key: "sets", href: "/sets", icon: "sets" },
  { key: "deliveries", href: "/deliveries", icon: "deliveries" },
  {
    key: "marketplaceOffers",
    href: "/marketplace-offers",
    icon: "marketplace-offers",
  },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DailyOverview", () => {
  it("renders live priority counts, attention links, catalog tiles, and collapsed technical status without raw endpoints", async () => {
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
      if (url.includes("/health/ready")) {
        return new Response(
          JSON.stringify({
            status: "ready",
            timestamp: "2026-12-20T12:00:00.000Z",
            checks: {
              database: { status: "ok", latencyMs: 4 },
              temporal: { status: "ok", latencyMs: 11 },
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
        catalogItems={CATALOG_ITEMS}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(await screen.findByText("1 due today")).toBeDefined();
    expect(screen.getByText("1 awaiting label · 1 packed")).toBeDefined();
    expect(screen.getByText("Unpaid orders")).toBeDefined();
    expect(screen.getByText("Unlinked marketplace offers")).toBeDefined();
    expect(screen.getByText("Products near expiry")).toBeDefined();
    expect(await screen.findByText("All services operational")).toBeDefined();

    // No raw proxy endpoint leaked in operator-facing text
    expect(document.body.textContent).not.toContain("/api/proxy/health/ready");
  });

  it("shows calm all-caught-up state and hides product cards when user lacks products:read", async () => {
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
      if (url.includes("/health/ready")) {
        return new Response(
          JSON.stringify({
            status: "ready",
            timestamp: "2026-12-20T12:00:00.000Z",
            checks: {
              database: { status: "ok", latencyMs: 3 },
              temporal: { status: "ok", latencyMs: 8 },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    render(<DailyOverview scopes={["orders:read"]} catalogItems={[]} />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(
      await screen.findByText("All caught up — no pending alerts."),
    ).toBeDefined();
    expect(screen.queryByText("Catalog & Stock")).toBeNull();
  });
});
