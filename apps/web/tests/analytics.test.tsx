import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  AnalyticsPeriod,
  type AnalyticsOverviewResponse,
} from "@openbase/contracts";
import { describe, expect, it, vi } from "vitest";
import { AnalyticsDashboard } from "@/features/analytics/analytics-dashboard";
import * as analyticsApi from "@/lib/api/analytics";
import * as integrationsApi from "@/lib/api/integrations";
import { createTestWrapper } from "./test-utils";

const sampleOverview: AnalyticsOverviewResponse = {
  period: AnalyticsPeriod.LAST_30_DAYS,
  from: "2026-11-25T00:00:00.000Z",
  to: "2026-12-25T00:00:00.000Z",
  currency: "PLN",
  excludedCurrenciesCount: 0,
  kpis: {
    grossRevenue: "12450.00",
    netRevenue: "10121.95",
    ordersCount: 42,
    unitsSold: 67,
    averageOrderValue: "296.43",
    previousGrossRevenue: "10000.00",
    grossRevenueDeltaPct: 24.5,
    previousOrdersCount: 38,
    ordersCountDeltaPct: 10.5,
    estimatedGrossProfit: "4200.00",
    estimatedMarginPct: 33.7,
    costCoveragePct: 92.4,
    storageCostValue: "18500.00",
    storageRetailValue: "31200.00",
    plannedIncomingCostValue: "3400.00",
    plannedDeliveriesCount: 2,
    belowMinStockCount: 1,
    outOfStockCount: 0,
  },
  dailySeries: [
    {
      date: "2026-12-24",
      ordersCount: 4,
      grossRevenue: "1200.00",
      estimatedGrossProfit: "410.00",
    },
  ],
  channels: [
    {
      integrationId: "550e8400-e29b-41d4-a716-446655440010",
      label: "Allegro Main",
      provider: "ALLEGRO",
      ordersCount: 42,
      grossRevenue: "12450.00",
      sharePct: 100,
      estimatedGrossProfit: "4200.00",
      costCoveragePct: 92.4,
    },
  ],
  topVariants: [],
  restockSoon: [
    {
      variantId: "var-low-1",
      productId: "prod-1",
      productName: "Coffee Beans",
      variantName: "1 kg",
      sku: "COF-1KG",
      imageUrl: null,
      totalSellable: 3,
      minStockAlert: 10,
      isBelowMinStock: true,
      sold30d: 30,
      daysOfStockLeft: 3,
      plannedIncomingQuantity: 20,
    },
  ],
  slowStock: [],
};

describe("AnalyticsDashboard", () => {
  it("renders KPI cards with cost coverage, switches periods, and exposes Plan delivery link in Restock Soon", async () => {
    const spy = vi
      .spyOn(analyticsApi, "getAnalyticsOverview")
      .mockResolvedValue(sampleOverview);
    vi.spyOn(integrationsApi, "listIntegrations").mockResolvedValue({
      data: [],
    });

    const wrapper = createTestWrapper({ locale: "en" });
    render(<AnalyticsDashboard />, { wrapper });

    await waitFor(() => {
      expect(screen.getByText("Est. product profit")).toBeDefined();
    });

    expect(
      screen.getByText(/Purchase cost filled for 92\.4% of sold units/),
    ).toBeDefined();
    expect(screen.getByText("Allegro Main")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith(
        { period: AnalyticsPeriod.LAST_7_DAYS, integrationId: undefined },
        expect.anything(),
      );
    });

    const restockButton = await screen.findByRole("button", {
      name: /Restock soon/i,
    });
    fireEvent.click(restockButton);
    const planLink = screen.getByRole("link", { name: /Plan delivery/i });
    expect(planLink.getAttribute("href")).toBe(
      "/deliveries/new?variantIds=var-low-1",
    );
  });
});
