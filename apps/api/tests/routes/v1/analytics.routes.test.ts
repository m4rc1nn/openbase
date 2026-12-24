import { describe, expect, it, vi } from "vitest";
import {
  AnalyticsPeriod,
  type AnalyticsOverviewResponse,
} from "@openbase/contracts";
import type { AnalyticsService } from "../../../src/services/analytics.service";
import { createJwtTestContext } from "./test-helpers";

const sampleResponse: AnalyticsOverviewResponse = {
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
    belowMinStockCount: 3,
    outOfStockCount: 1,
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
  restockSoon: [],
  slowStock: [],
};

describe("Analytics /api/v1/analytics/overview route", () => {
  it("denies access without analytics:read (warehouse_picker) and returns data for manager/admin", async () => {
    const ctx = await createJwtTestContext();
    const service: AnalyticsService = {
      getOverview: vi.fn().mockResolvedValue(sampleResponse),
    };
    const app = await ctx.createApp({ analytics: service });

    try {
      const pickerToken = await ctx.signUserToken({
        sub: "picker-1",
        role: "warehouse_picker",
        scopes: [
          "orders:read",
          "products:read",
          "inventory:read",
          "deliveries:receive",
        ],
      });
      const denied = await app.inject({
        method: "GET",
        url: "/api/v1/analytics/overview?period=30d",
        headers: { authorization: `Bearer ${pickerToken}` },
      });
      expect(denied.statusCode).toBe(403);

      const managerToken = await ctx.signUserToken({
        sub: "manager-1",
        role: "manager",
        scopes: ["analytics:read"],
      });
      const ok = await app.inject({
        method: "GET",
        url: "/api/v1/analytics/overview?period=30d",
        headers: { authorization: `Bearer ${managerToken}` },
      });
      expect(ok.statusCode).toBe(200);
      const body = ok.json<AnalyticsOverviewResponse>();
      expect(body.kpis.grossRevenue).toBe("12450.00");
      expect(body.kpis.costCoveragePct).toBe(92.4);
      expect(service.getOverview).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });
});
