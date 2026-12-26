import {
  InventoryMovementType,
  InventoryReferenceType,
  type ProductVariant,
} from "@openbase/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VariantMovementsSection } from "@/features/products/variant-movements-section";
import { VariantReservationsList } from "@/features/products/variant-reservations-list";
import { VariantStockCounters } from "@/features/products/variant-stock-counters";
import type * as ApiModule from "@/lib/api";
import { createTestWrapper } from "./test-utils";

const mockListInventoryReservations = vi.fn();
const mockListInventoryMovements = vi.fn();

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    listInventoryReservations: (...args: unknown[]) =>
      mockListInventoryReservations(...args),
    listInventoryMovements: (...args: unknown[]) =>
      mockListInventoryMovements(...args),
  };
});

const variant: ProductVariant = {
  id: "var-1",
  accountId: "acc-1",
  productId: "prod-1",
  sku: "LOG-MX3S",
  ean: "5901234567890",
  name: "Graphite",
  priceGross: "399.00",
  purchasePriceGross: null,
  currency: "PLN",
  vatRate: "23.00",
  weightGrams: null,
  lengthMm: null,
  widthMm: null,
  heightMm: null,
  attributes: {},
  aggregateRevision: 2,
  totalOnHand: 23,
  totalReserved: 0,
  totalUnreserved: 23,
  totalSellable: 23,
  safetyStock: 0,
  plannedIncomingQuantity: 0,
  sold30d: 0,
  nearExpiryQuantity: 0,
  listingsCount: 1,
  usedInBundlesCount: 0,
  createdAt: "2026-11-28T12:00:00.000Z",
  updatedAt: "2026-11-28T12:00:00.000Z",
};

describe("Variant stock primitives (single stock per variant + immutable history snapshots)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders counters, active order reservations, and immutable historical movement snapshots without warehouse concepts", async () => {
    mockListInventoryReservations.mockResolvedValue({
      data: [
        {
          id: "res-1",
          accountId: "acc-1",
          orderId: "ord-1",
          orderItemId: "item-1",
          externalOrderId: "ALLEGRO-ORD-99",
          orderStatus: "PAID",
          variantId: "var-1",
          quantity: 2,
          status: "ACTIVE",
          createdAt: "2026-11-29T10:00:00.000Z",
          updatedAt: "2026-11-29T10:00:00.000Z",
        },
      ],
    });
    mockListInventoryMovements.mockResolvedValue({
      data: [
        {
          id: "mov-dispatch",
          accountId: "acc-1",
          variantId: "var-1",
          productId: "prod-1",
          productName: "Logitech MX Master 3S",
          sku: "LOG-MX3S",
          type: InventoryMovementType.DISPATCH,
          deltaOnHand: -2,
          deltaReserved: -2,
          resultingOnHand: 23,
          resultingReserved: 0,
          resultingStockVersion: 3,
          resultingAggregateRevision: 3,
          reason: "Order fulfilled",
          referenceType: InventoryReferenceType.ORDER,
          referenceId: "ord-1",
          actorId: "user-1",
          actorType: "user",
          createdAt: "2026-11-29T11:00:00.000Z",
        },
        {
          id: "mov-reserve",
          accountId: "acc-1",
          variantId: "var-1",
          productId: "prod-1",
          productName: "Logitech MX Master 3S",
          sku: "LOG-MX3S",
          type: InventoryMovementType.RESERVATION,
          deltaOnHand: 0,
          deltaReserved: 2,
          resultingOnHand: 25,
          resultingReserved: 2,
          resultingStockVersion: 2,
          resultingAggregateRevision: 2,
          reason: "Reserved for order #ALLEGRO-ORD-99",
          referenceType: InventoryReferenceType.ORDER,
          referenceId: "ord-1",
          actorId: "user-1",
          actorType: "user",
          createdAt: "2026-11-29T10:00:00.000Z",
        },
      ],
      pageInfo: { nextCursor: null, hasMore: false, limit: 10 },
    });

    const Wrapper = createTestWrapper({ locale: "en" });
    render(
      <Wrapper>
        <div>
          <VariantStockCounters variant={variant} />
          <VariantReservationsList variantId="var-1" totalReserved={2} />
          <VariantMovementsSection variantId="var-1" />
        </div>
      </Wrapper>,
    );

    expect(screen.queryByText("MAIN")).toBeNull();
    expect(screen.getAllByText("23")).toHaveLength(2);

    expect(await screen.findByText("#ALLEGRO-ORD-99")).toBeTruthy();

    await waitFor(() => {
      // Historical snapshot on reservation preserves pre-dispatch 25 pcs and res. 2
      expect(screen.getByText("25 pcs")).toBeTruthy();
      expect(screen.getByText("(res. 2)")).toBeTruthy();
      expect(screen.getByText("23 pcs")).toBeTruthy();
      expect(screen.getByText("Order fulfilled")).toBeTruthy();
      expect(
        screen.getByText("Reserved for order #ALLEGRO-ORD-99"),
      ).toBeTruthy();
      expect(screen.queryByText("(res. 0)")).toBeNull();
    });
  });
});
