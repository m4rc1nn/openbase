import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../messages/en.json";
import { DailyOverview } from "@/components/openbase/daily-overview";
import { AutoPairDialog } from "@/features/marketplace-offers/auto-pair-dialog";
import { listMarketplaceOffers } from "@/lib/api/marketplace-offers";
import { listOrders } from "@/lib/api/orders";
import { listProducts } from "@/lib/api/products";

vi.mock("@/lib/api/orders", () => ({
  listOrders: vi.fn(),
}));
vi.mock("@/lib/api/products", () => ({
  listProducts: vi.fn(),
}));
vi.mock("@/lib/api/marketplace-offers", () => ({
  listMarketplaceOffers: vi.fn(),
}));

const mockListOrders = vi.mocked(listOrders);
const mockListProducts = vi.mocked(listProducts);
const mockListOffers = vi.mocked(listMarketplaceOffers);

function renderWithQuery(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("Phase 4 overview and offers ergonomics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows an error alert instead of false All caught up when overview API fails", async () => {
    mockListOrders.mockRejectedValue(new Error("Upstream unavailable"));
    mockListProducts.mockRejectedValue(new Error("Upstream unavailable"));
    mockListOffers.mockRejectedValue(new Error("Upstream unavailable"));

    renderWithQuery(
      <DailyOverview scopes={["orders:read", "products:read"]} />,
    );

    await waitFor(
      () => {
        expect(
          screen.getAllByRole("button", { name: /Retry/i }).length,
        ).toBeGreaterThanOrEqual(1);
      },
      { timeout: 3000 },
    );
    expect(screen.queryByText(/All caught up/i)).toBeNull();
  });

  it("keeps due-today urgency badge visible when toShipCount exceeds 50", async () => {
    const todayIso = new Date().toISOString();
    mockListOrders.mockResolvedValue({
      data: [
        {
          id: "ord-1",
          accountId: "acc-1",
          integrationId: "int-1",
          externalOrderId: "EXT-1",
          status: "PAID",
          paymentStatus: "PAID",
          customerName: "Jan",
          customerEmail: "jan@example.com",
          customerPhone: null,
          invoiceAddress: null,
          pickupPointId: null,
          primaryItem: null,
          shipment: null,
          externalCreatedAt: null,
          metadata: {},
          deliveryAddress: {
            name: "Jan",
            street: "Main",
            buildingNumber: "1",
            postalCode: "00-001",
            city: "Warsaw",
            countryCode: "PL",
          },
          currency: "PLN",
          totalGross: "100.00",
          dispatchDeadline: todayIso,
          createdAt: todayIso,
          updatedAt: todayIso,
        },
      ],
      nextCursor: null,
      counts: {
        toShip: 75,
        unpaid: 0,
        dispatched: 0,
        delivered: 0,
        cancelledReturned: 0,
        all: 75,
      },
    } as never);
    mockListProducts.mockResolvedValue({
      data: [],
      nextCursor: null,
      summary: {
        totalCount: 0,
        activeCount: 0,
        archivedCount: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
        nearExpiryProductsCount: 0,
        belowMinStockVariantsCount: 0,
      },
    } as never);
    mockListOffers.mockResolvedValue({
      data: [],
      nextCursor: null,
      summary: {
        total: 0,
        linked: 0,
        unlinked: 0,
        syncFailed: 0,
        syncPending: 0,
      },
    } as never);

    renderWithQuery(
      <DailyOverview scopes={["orders:read", "products:read"]} />,
    );

    expect(await screen.findByText("75")).toBeTruthy();
    expect(screen.getByText("At least 1 due today")).toBeTruthy();
  });

  it("disables AutoPairDialog submit when all matching/creation options are unchecked", () => {
    renderWithQuery(<AutoPairDialog open onOpenChange={vi.fn()} />);

    const checkboxes = screen.getAllByRole("checkbox");
    const skuCheckbox = checkboxes[0];
    const eanCheckbox = checkboxes[1];
    if (!skuCheckbox || !eanCheckbox) {
      throw new Error("Expected SKU and EAN checkboxes to render");
    }
    // Uncheck matchBySku and matchByEan (createMissingProducts is false by default)
    fireEvent.click(skuCheckbox);
    fireEvent.click(eanCheckbox);

    const runButton = screen.getByRole("button", {
      name: /Run auto-pair/i,
    }) as HTMLButtonElement;
    expect(runButton.disabled).toBe(true);
  });
});
