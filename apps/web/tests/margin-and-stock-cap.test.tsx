import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  OrderStatus,
  PaymentStatus,
  ProductVariantKind,
  type MarketplaceOfferSummary,
  type OfferSyncStatus,
  type OrderLineItemResponse,
  type OrderSummary,
  type ProductListing,
  type ProductVariant,
} from "@openbase/contracts";
import { AuthProvider } from "@/components/layout/auth-context";
import { MarketplaceOffersTable } from "@/features/marketplace-offers/marketplace-offers-table";
import { ListingStockCapDialog } from "@/components/catalog/listing-stock-cap-dialog";
import { computeVariantMargin } from "@/features/products/margin";
import { VariantOffersList } from "@/features/products/variant-offers-list";
import { computeOrderEstimatedMargin } from "@/features/orders/order-margin";
import { VariantFormFields } from "@/features/products/variant-form-fields";
import { OrderItemsTable } from "@/features/orders/order-items-table";
import { OrdersTable } from "@/features/orders/orders-table";
import * as productsApi from "@/lib/api/products";
import { createTestWrapper, DEFAULT_TEST_USER } from "./test-utils";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => "/orders",
  useSearchParams: () => new URLSearchParams(),
}));

describe("computeVariantMargin", () => {
  it("computes profit and margin % using integer cents", () => {
    const result = computeVariantMargin("100.00", "60.00");
    expect(result).toEqual({
      profitPerUnit: 40,
      marginPercent: 40,
      isLossOrZero: false,
    });
  });

  it("flags loss or zero profit", () => {
    expect(computeVariantMargin("50.00", "60.00")?.isLossOrZero).toBe(true);
    expect(computeVariantMargin("50.00", "50.00")?.isLossOrZero).toBe(true);
  });

  it("returns null when purchase cost is empty", () => {
    expect(computeVariantMargin("100.00", "")).toBeNull();
    expect(computeVariantMargin("100.00", null)).toBeNull();
  });
});

describe("computeOrderEstimatedMargin", () => {
  const baseItem = (
    overrides: Partial<OrderLineItemResponse>,
  ): OrderLineItemResponse => ({
    id: "item-1",
    orderId: "ord-1",
    sku: "SKU-1",
    ean: null,
    name: "Item",
    quantity: 1,
    unitPriceGross: "100.00",
    vatRate: "23.00",
    metadata: {},
    createdAt: "2026-12-08T10:00:00.000Z",
    ...overrides,
  });

  it("returns COMPLETE when all items have SNAPSHOT cost in matching currency", () => {
    const result = computeOrderEstimatedMargin(
      [
        baseItem({
          quantity: 2,
          unitPriceGross: "100.00",
          unitPurchasePriceGross: "60.00",
          unitPurchasePriceCurrency: "PLN",
          purchasePriceSource: "SNAPSHOT",
        }),
      ],
      "PLN",
    );
    expect(result).toMatchObject({
      status: "COMPLETE",
      coveredItemCount: 1,
      totalItemCount: 1,
      coveredRevenue: 200,
      coveredCost: 120,
      estimatedProfit: 80,
      marginPercent: 40,
      hasFallback: false,
      hasCurrencyMismatch: false,
    });
  });

  it("returns ESTIMATED when all items are covered but at least one uses VARIANT_FALLBACK", () => {
    const result = computeOrderEstimatedMargin(
      [
        baseItem({
          unitPurchasePriceGross: "60.00",
          unitPurchasePriceCurrency: "PLN",
          purchasePriceSource: "VARIANT_FALLBACK",
        }),
      ],
      "PLN",
    );
    expect(result.status).toBe("ESTIMATED");
    expect(result.hasFallback).toBe(true);
  });

  it("returns PARTIAL when some items lack cost or have currency mismatch", () => {
    const result = computeOrderEstimatedMargin(
      [
        baseItem({
          id: "item-1",
          unitPriceGross: "100.00",
          unitPurchasePriceGross: "50.00",
          unitPurchasePriceCurrency: "PLN",
          purchasePriceSource: "SNAPSHOT",
        }),
        baseItem({
          id: "item-2",
          unitPriceGross: "80.00",
          unitPurchasePriceGross: "40.00",
          unitPurchasePriceCurrency: "EUR",
          purchasePriceSource: "SNAPSHOT",
        }),
      ],
      "PLN",
    );
    expect(result).toMatchObject({
      status: "PARTIAL",
      coveredItemCount: 1,
      totalItemCount: 2,
      coveredRevenue: 100,
      coveredCost: 50,
      estimatedProfit: 50,
      hasCurrencyMismatch: true,
    });
  });

  it("returns UNAVAILABLE when no items have matching-currency cost", () => {
    const result = computeOrderEstimatedMargin(
      [baseItem({ unitPurchasePriceGross: null, purchasePriceSource: null })],
      "PLN",
    );
    expect(result.status).toBe("UNAVAILABLE");
  });
});

describe("VariantFormFields UX & feature flag gating", () => {
  it("keeps optional parameters collapsed by default and auto-expands on validation error", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <AuthProvider
          user={null}
          features={{ offerMaxStock: false, purchaseCost: false }}
        >
          <VariantFormFields
            mode="create"
            productName="Test"
            isPending={false}
            error={null}
            idPrefix="test-var"
            submitLabel="Save"
            pendingLabel="Saving"
            onSubmit={vi.fn()}
          />
        </AuthProvider>
      </Wrapper>,
    );

    const toggle = screen.getByRole("button", { name: /Optional Parameters/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Add parameter")).toBeNull();
    expect(screen.queryByLabelText(/Purchase cost/i)).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Add parameter")).toBeTruthy();
  });

  it("renders purchase price input and muted read-only margin summary only when purchaseCost flag is enabled", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <AuthProvider
          user={DEFAULT_TEST_USER}
          features={{ offerMaxStock: false, purchaseCost: true }}
        >
          <VariantFormFields
            mode="create"
            productName="Test"
            isPending={false}
            error={null}
            idPrefix="test-var"
            submitLabel="Save"
            pendingLabel="Saving"
            onSubmit={vi.fn()}
          />
        </AuthProvider>
      </Wrapper>,
    );

    const priceInput = screen.getByLabelText(/Gross price/i);
    const costInput = screen.getByLabelText(/Purchase cost/i);
    expect(screen.queryByTestId("variant-margin-summary")).toBeNull();

    fireEvent.change(priceInput, { target: { value: "100.00" } });
    fireEvent.change(costInput, { target: { value: "60.00" } });

    const summary = screen.getByTestId("variant-margin-summary");
    expect(summary.textContent).toContain("40.0%");
  });
});

describe("OrderItemsTable estimated margin display", () => {
  it("shows fallback label, partial margin notice, and fee-exclusion disclaimer when purchaseCost is enabled", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <AuthProvider
          user={DEFAULT_TEST_USER}
          features={{ offerMaxStock: false, purchaseCost: true }}
        >
          <OrderItemsTable
            currency="PLN"
            items={[
              {
                id: "item-1",
                orderId: "ord-1",
                sku: "SKU-1",
                ean: null,
                name: "Item 1",
                quantity: 1,
                unitPriceGross: "100.00",
                unitPurchasePriceGross: "60.00",
                unitPurchasePriceCurrency: "PLN",
                purchasePriceSource: "VARIANT_FALLBACK",
                vatRate: "23.00",
                metadata: {},
                createdAt: "2026-12-08T10:00:00.000Z",
              },
              {
                id: "item-2",
                orderId: "ord-1",
                sku: "SKU-2",
                ean: null,
                name: "Item 2",
                quantity: 1,
                unitPriceGross: "50.00",
                unitPurchasePriceGross: null,
                unitPurchasePriceCurrency: null,
                purchasePriceSource: null,
                vatRate: "23.00",
                metadata: {},
                createdAt: "2026-12-08T10:00:00.000Z",
              },
            ]}
            summary={{
              totalGross: "150.00",
              totalUnits: 2,
              deliveryCostAmount: "0.00",
            }}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(screen.getByText(/current variant cost/i)).toBeTruthy();
    const marginBox = screen.getByTestId("order-estimated-margin");
    expect(marginBox.textContent).toContain(
      "Partial product margin (1 of 2 items)",
    );
    expect(marginBox.textContent).toContain(
      "Excludes shipping and marketplace fees. Not accounting profit.",
    );
  });
});

describe("Listing stock sync toggle & disabled-sync guards", () => {
  it("shows sync-disabled warning inside ListingStockCapDialog when syncStockEnabled is false", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <AuthProvider
          user={null}
          features={{ offerMaxStock: true, purchaseCost: false }}
        >
          <ListingStockCapDialog
            open
            onOpenChange={vi.fn()}
            productId="prod-1"
            variantId="var-1"
            listingId="list-1"
            offerTitle="Test Offer"
            externalOfferId="7782653110"
            currentMaxPublishedStock={5}
            syncStockEnabled={false}
          />
        </AuthProvider>
      </Wrapper>,
    );

    const status = screen.getByRole("status");
    expect(status.textContent).toContain(
      "Stock synchronization is currently disabled on this offer.",
    );
  });

  it("omits stock cap badge from MarketplaceOffersTable while keeping stock cap row action", () => {
    const Wrapper = createTestWrapper();
    const onSetStockCap = vi.fn();
    const offer: MarketplaceOfferSummary = {
      id: "offer-1",
      accountId: "acc-1",
      integrationId: "int-1",
      integrationName: "Allegro",
      integrationProvider: "ALLEGRO",
      externalOfferId: "7782653110",
      externalUrl: null,
      name: "Test Offer",
      externalSku: "SKU-1",
      ean: null,
      priceGross: "159.90",
      currency: "PLN",
      availableStock: 15,
      publicationStatus: "ACTIVE",
      lastFetchedAt: "2026-12-09T18:03:00.000Z",
      linkedVariant: {
        listingId: "list-1",
        variantId: "var-1",
        productId: "prod-1",
        productName: "Test Product",
        variantName: "Test Variant",
        sku: "SKU-1",
        ean: null,
        syncStockEnabled: false,
        maxPublishedStock: 5,
        syncStatus: "DISABLED" as OfferSyncStatus,
        requestedVersion: 1,
        lastSyncedVersion: 1,
        lastSyncedStock: 15,
        lastSyncedAt: "2026-12-09T18:03:00.000Z",
        lastSyncError: null,
      },
    };

    render(
      <Wrapper>
        <AuthProvider
          user={null}
          features={{ offerMaxStock: true, purchaseCost: false }}
        >
          <MarketplaceOffersTable
            offers={[offer]}
            totalCount={1}
            rowSelection={{}}
            onRowSelectionChange={vi.fn()}
            hasNextPage={false}
            isFetchingNextPage={false}
            onLoadMore={vi.fn()}
            onPairOffer={vi.fn()}
            onRequestUnpair={vi.fn()}
            onSyncListingStock={vi.fn()}
            onSetStockCap={onSetStockCap}
            isSyncingStock={false}
          />
        </AuthProvider>
      </Wrapper>,
    );

    const table = within(screen.getByRole("table"));
    expect(screen.queryByText("Limit: max 5")).toBeNull();
    fireEvent.click(
      table.getByRole("button", { name: "Operations for 7782653110" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /Stock limit: 5/i }));
    expect(onSetStockCap).toHaveBeenCalledWith(offer);
  });

  it("disables Sync stock and calls updateProductListing when toggling sync in VariantOffersList", async () => {
    const Wrapper = createTestWrapper();
    const updateSpy = vi
      .spyOn(productsApi, "updateProductListing")
      .mockResolvedValue({} as ProductListing);

    const variant: ProductVariant = {
      id: "var-1",
      accountId: "acc-1",
      productId: "prod-1",
      sku: "SKU-1",
      ean: null,
      name: "Test Variant",
      priceGross: "159.90",
      purchasePriceGross: null,
      currency: "PLN",
      vatRate: "23.00",
      weightGrams: null,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
      attributes: {},
      aggregateRevision: 1,
      totalOnHand: 15,
      totalReserved: 0,
      totalUnreserved: 15,
      totalSellable: 15,
      plannedIncomingQuantity: 0,
      sold30d: 0,
      listingsCount: 1,
      usedInBundlesCount: 0,
      nearestExpiresAt: null,
      nearExpiryQuantity: 0,
      createdAt: "2026-12-09T18:00:00.000Z",
      updatedAt: "2026-12-09T18:00:00.000Z",
    };

    const listings: ProductListing[] = [
      {
        id: "list-1",
        accountId: "acc-1",
        variantId: "var-1",
        integrationId: "int-1",
        integrationName: "Allegro",
        integrationProvider: "ALLEGRO",
        externalOfferId: "7782653110",
        externalSku: null,
        syncStockEnabled: false,
        maxPublishedStock: 5,
        requestedVersion: 1,
        lastSyncedVersion: 1,
        lastSyncedStock: 15,
        lastSyncedAt: "2026-12-09T18:03:00.000Z",
        lastSyncError: null,
        offerTitle: "Test Offer",
        offerPublicationStatus: "ACTIVE",
        offerAvailableStock: 15,
        offerPriceGross: "159.90",
        offerCurrency: "PLN",
        offerImageUrl: null,
        offerExternalUrl: null,
        createdAt: "2026-12-09T18:00:00.000Z",
        updatedAt: "2026-12-09T18:03:00.000Z",
      },
    ];

    render(
      <Wrapper>
        <AuthProvider
          user={null}
          features={{ offerMaxStock: true, purchaseCost: false }}
        >
          <VariantOffersList
            productId="prod-1"
            variant={variant}
            listings={listings}
          />
        </AuthProvider>
      </Wrapper>,
    );

    const syncNowButton = screen.getByRole("button", {
      name: /Sync stock/i,
    });
    expect(syncNowButton.getAttribute("aria-disabled")).toBe("true");

    fireEvent.click(
      screen.getByRole("button", { name: "Operations for 7782653110" }),
    );
    const enableItem = screen.getByRole("menuitem", { name: /Enable sync/i });
    fireEvent.click(enableItem);

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith("var-1", "list-1", {
        syncStockEnabled: true,
      });
    });
    updateSpy.mockRestore();
  });
});

describe("RBAC-gated profit & margin visibility across surfaces", () => {
  const managerUser = {
    id: "user-manager",
    accountId: "acc-1",
    email: "manager@example.test",
    name: "Manager",
    role: "manager" as const,
    status: "ACTIVE" as const,
    scopes: [
      "orders:read",
      "products:read",
      "inventory:read",
      "analytics:read",
    ],
    mustChangePassword: false,
    lastLoginAt: null,
    createdAt: "2026-12-01T10:00:00.000Z",
  };
  const pickerUser = {
    id: "user-picker",
    accountId: "acc-1",
    email: "picker@example.test",
    name: "Picker",
    role: "warehouse_picker" as const,
    status: "ACTIVE" as const,
    scopes: ["orders:read", "products:read", "inventory:read"],
    mustChangePassword: false,
    lastLoginAt: null,
    createdAt: "2026-12-01T10:00:00.000Z",
  };

  it("shows muted unavailable hint in OrderItemsTable when no cost exists, and hides for warehouse_picker", () => {
    const Wrapper = createTestWrapper();
    const { rerender } = render(
      <Wrapper>
        <AuthProvider
          user={managerUser}
          features={{ offerMaxStock: true, purchaseCost: true }}
        >
          <OrderItemsTable
            currency="PLN"
            items={[
              {
                id: "item-1",
                orderId: "ord-1",
                sku: "SKU-1",
                ean: null,
                name: "Item 1",
                quantity: 1,
                unitPriceGross: "100.00",
                unitPurchasePriceGross: null,
                unitPurchasePriceCurrency: null,
                purchasePriceSource: null,
                vatRate: "23.00",
                metadata: {},
                createdAt: "2026-12-08T10:00:00.000Z",
              },
            ]}
            summary={{
              totalGross: "100.00",
              totalUnits: 1,
              deliveryCostAmount: "0.00",
            }}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(
      screen.getByTestId("order-estimated-margin-unavailable").textContent,
    ).toContain("No purchase cost set for items in this order.");

    rerender(
      <Wrapper>
        <AuthProvider
          user={pickerUser}
          features={{ offerMaxStock: true, purchaseCost: true }}
        >
          <OrderItemsTable
            currency="PLN"
            items={[
              {
                id: "item-1",
                orderId: "ord-1",
                sku: "SKU-1",
                ean: null,
                name: "Item 1",
                quantity: 1,
                unitPriceGross: "100.00",
                unitPurchasePriceGross: "50.00",
                unitPurchasePriceCurrency: "PLN",
                purchasePriceSource: "SNAPSHOT",
                vatRate: "23.00",
                metadata: {},
                createdAt: "2026-12-08T10:00:00.000Z",
              },
            ]}
            summary={{
              totalGross: "100.00",
              totalUnits: 1,
              deliveryCostAmount: "0.00",
            }}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(screen.queryByTestId("order-estimated-margin")).toBeNull();
    expect(
      screen.queryByTestId("order-estimated-margin-unavailable"),
    ).toBeNull();

    rerender(
      <Wrapper>
        <AuthProvider
          user={null}
          features={{ offerMaxStock: true, purchaseCost: true }}
        >
          <OrderItemsTable
            currency="PLN"
            items={[
              {
                id: "item-1",
                orderId: "ord-1",
                sku: "SKU-1",
                ean: null,
                name: "Item 1",
                quantity: 1,
                unitPriceGross: "100.00",
                unitPurchasePriceGross: "50.00",
                unitPurchasePriceCurrency: "PLN",
                purchasePriceSource: "SNAPSHOT",
                vatRate: "23.00",
                metadata: {},
                createdAt: "2026-12-08T10:00:00.000Z",
              },
            ]}
            summary={{
              totalGross: "100.00",
              totalUnits: 1,
              deliveryCostAmount: "0.00",
            }}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(screen.queryByTestId("order-estimated-margin")).toBeNull();
    expect(
      screen.queryByTestId("order-estimated-margin-unavailable"),
    ).toBeNull();
  });

  it("renders inline offer margin and set cost label in MarketplaceOffersTable, hidden for warehouse_picker", () => {
    const Wrapper = createTestWrapper();
    const offer: MarketplaceOfferSummary = {
      id: "offer-margin-1",
      accountId: "acc-1",
      integrationId: "int-1",
      integrationName: "Allegro",
      integrationProvider: "ALLEGRO",
      externalOfferId: "123456",
      externalUrl: null,
      name: "Bundle Offer",
      externalSku: "SET-1",
      ean: null,
      priceGross: "100.00",
      currency: "PLN",
      availableStock: 4,
      publicationStatus: "ACTIVE",
      lastFetchedAt: "2026-12-09T18:03:00.000Z",
      linkedVariant: {
        listingId: "list-1",
        variantId: "var-1",
        productId: "prod-1",
        productName: "Set Product",
        variantName: "Set",
        sku: "SET-1",
        ean: null,
        kind: ProductVariantKind.BUNDLE,
        purchasePriceGross: "60.00",
        currency: "PLN",
        syncStockEnabled: true,
        maxPublishedStock: null,
        syncStatus: "SYNCED" as OfferSyncStatus,
        requestedVersion: 1,
        lastSyncedVersion: 1,
        lastSyncedStock: 4,
        lastSyncedAt: "2026-12-09T18:03:00.000Z",
        lastSyncError: null,
      },
    };

    const { rerender } = render(
      <Wrapper>
        <AuthProvider
          user={managerUser}
          features={{ offerMaxStock: true, purchaseCost: true }}
        >
          <MarketplaceOffersTable
            offers={[offer]}
            totalCount={1}
            rowSelection={{}}
            onRowSelectionChange={vi.fn()}
            hasNextPage={false}
            isFetchingNextPage={false}
            onLoadMore={vi.fn()}
            onPairOffer={vi.fn()}
            onRequestUnpair={vi.fn()}
            onSyncListingStock={vi.fn()}
            isSyncingStock={false}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(screen.getByText(/40\.0%/)).toBeTruthy();
    expect(screen.getByText(/Set cost:/i)).toBeTruthy();

    rerender(
      <Wrapper>
        <AuthProvider
          user={pickerUser}
          features={{ offerMaxStock: true, purchaseCost: true }}
        >
          <MarketplaceOffersTable
            offers={[offer]}
            totalCount={1}
            rowSelection={{}}
            onRowSelectionChange={vi.fn()}
            hasNextPage={false}
            isFetchingNextPage={false}
            onLoadMore={vi.fn()}
            onPairOffer={vi.fn()}
            onRequestUnpair={vi.fn()}
            onSyncListingStock={vi.fn()}
            isSyncingStock={false}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(screen.queryByText(/40\.0%/)).toBeNull();
    expect(screen.queryByText(/Set cost:/i)).toBeNull();
  });

  it("renders inline estimated margin in OrdersTable with partial suffix and hides for warehouse_picker", () => {
    const Wrapper = createTestWrapper();
    const order: OrderSummary = {
      id: "ord-margin-1",
      accountId: "acc-1",
      integrationId: "int-1",
      externalOrderId: "EXT-M1",
      status: OrderStatus.PAID,
      paymentStatus: PaymentStatus.PAID,
      customerName: "Jan Kowalski",
      customerEmail: "jan@example.test",
      customerPhone: null,
      deliveryAddress: {
        name: "Jan Kowalski",
        street: "ul. Test 1",
        buildingNumber: "1",
        postalCode: "00-001",
        city: "Warszawa",
        countryCode: "PL",
      },
      invoiceAddress: null,
      pickupPointId: null,
      totalGross: "200.00",
      currency: "PLN",
      estimatedMargin: {
        status: "PARTIAL",
        coveredItemCount: 2,
        totalItemCount: 3,
        coveredRevenue: 150,
        coveredCost: 100,
        estimatedProfit: 50,
        marginPercent: 33.33,
        isLossOrZero: false,
      },
      metadata: {},
      externalCreatedAt: null,
      createdAt: "2026-12-09T12:00:00.000Z",
      updatedAt: "2026-12-09T12:00:00.000Z",
    };

    const { rerender } = render(
      <Wrapper>
        <AuthProvider
          user={managerUser}
          features={{ offerMaxStock: true, purchaseCost: true }}
        >
          <OrdersTable
            orders={[order]}
            integrationNames={new Map([["int-1", "Allegro"]])}
            rowSelection={{}}
            onRowSelectionChange={vi.fn()}
            hasNextPage={false}
            isFetchingNextPage={false}
            onLoadMore={vi.fn()}
            onRequestStatusTransition={vi.fn()}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(screen.getByText(/33%/)).toBeTruthy();
    expect(screen.getByText("(2/3)")).toBeTruthy();

    rerender(
      <Wrapper>
        <AuthProvider
          user={pickerUser}
          features={{ offerMaxStock: true, purchaseCost: true }}
        >
          <OrdersTable
            orders={[order]}
            integrationNames={new Map([["int-1", "Allegro"]])}
            rowSelection={{}}
            onRowSelectionChange={vi.fn()}
            hasNextPage={false}
            isFetchingNextPage={false}
            onLoadMore={vi.fn()}
            onRequestStatusTransition={vi.fn()}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(screen.queryByText(/33%/)).toBeNull();
    expect(screen.queryByText("(2/3)")).toBeNull();
  });

  it("shows currency-mismatch hint when OrderItemsTable has only mismatched-currency costs", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <AuthProvider
          user={managerUser}
          features={{ offerMaxStock: true, purchaseCost: true }}
        >
          <OrderItemsTable
            currency="PLN"
            items={[
              {
                id: "item-eur",
                orderId: "ord-eur",
                sku: "SKU-EUR",
                ean: null,
                name: "EUR Item",
                quantity: 1,
                unitPriceGross: "100.00",
                unitPurchasePriceGross: "20.00",
                unitPurchasePriceCurrency: "EUR",
                purchasePriceSource: "SNAPSHOT",
                vatRate: "23.00",
                metadata: {},
                createdAt: "2026-12-08T10:00:00.000Z",
              },
            ]}
            summary={{
              totalGross: "100.00",
              totalUnits: 1,
              deliveryCostAmount: "0.00",
            }}
          />
        </AuthProvider>
      </Wrapper>,
    );

    expect(
      screen.getByTestId("order-estimated-margin-unavailable").textContent,
    ).toContain("different currency");
  });
});
