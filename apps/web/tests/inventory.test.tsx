import {
  InventoryMovementType,
  InventoryReferenceType,
  ProductStatus,
  type ProductSummary,
} from "@openbase/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "@/lib/api";
import { ProductStockCard } from "@/features/products/product-stock-card";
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

const product: ProductSummary = {
  id: "prod-1",
  accountId: "acc-1",
  name: "Logitech MX Master 3S",
  description: null,
  category: "Mice",
  status: ProductStatus.ACTIVE,
  metadata: {},
  variants: [
    {
      id: "var-1",
      accountId: "acc-1",
      productId: "prod-1",
      sku: "LOG-MX3S",
      ean: "5901234567890",
      name: "Graphite",
      priceGross: "399.00",
      currency: "PLN",
      vatRate: "23.00",
      weightGrams: 141,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
      attributes: {},
      aggregateRevision: 2,
      totalOnHand: 25,
      totalReserved: 5,
      totalUnreserved: 20,
      totalSellable: 20,
      listingsCount: 1,
      createdAt: "2026-11-28T12:00:00.000Z",
      updatedAt: "2026-11-28T12:00:00.000Z",
    },
  ],
  linkedIntegrations: [],
  createdAt: "2026-11-28T12:00:00.000Z",
  updatedAt: "2026-11-28T12:00:00.000Z",
};

describe("ProductStockCard (single MAIN warehouse on Product)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders onHand, reserved, sellable, active order reservations, and movement history", async () => {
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
          quantity: 5,
          status: "ACTIVE",
          createdAt: "2026-11-29T10:00:00.000Z",
          updatedAt: "2026-11-29T10:00:00.000Z",
        },
      ],
    });
    mockListInventoryMovements.mockResolvedValue({
      data: [
        {
          id: "mov-1",
          accountId: "acc-1",
          variantId: "var-1",
          productId: "prod-1",
          productName: "Logitech MX Master 3S",
          sku: "LOG-MX3S",
          type: InventoryMovementType.OPENING_BALANCE,
          deltaOnHand: 25,
          deltaReserved: 0,
          resultingOnHand: 25,
          resultingReserved: 0,
          resultingStockVersion: 1,
          resultingAggregateRevision: 1,
          reason: "Initial MAIN stock",
          referenceType: InventoryReferenceType.MANUAL,
          referenceId: null,
          actorId: "user-1",
          actorType: "user",
          createdAt: "2026-11-29T09:00:00.000Z",
        },
      ],
      pageInfo: { nextCursor: null, hasMore: false, limit: 10 },
    });

    const Wrapper = createTestWrapper({ locale: "en" });
    render(
      <Wrapper>
        <ProductStockCard product={product} />
      </Wrapper>,
    );

    expect(screen.getByText("MAIN")).toBeTruthy();
    expect(screen.getByText("25")).toBeTruthy();
    expect(screen.getByText("20")).toBeTruthy();

    expect(await screen.findByText("#ALLEGRO-ORD-99")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Movement history" }));

    await waitFor(() => {
      expect(screen.getByText("Initial MAIN stock")).toBeTruthy();
    });
  });
});
