import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  type MarketplaceOfferSummary,
  type OfferSyncStatus,
  type OrderLineItemResponse,
  type ProductListing,
  type ProductVariant,
} from "@openbase/contracts";
import { AuthProvider } from "@/components/layout/auth-context";
import { OfferExpandedRow } from "@/features/marketplace-offers/offer-expanded-row";
import { ListingStockCapDialog } from "@/components/catalog/listing-stock-cap-dialog";
import { computeVariantMargin } from "@/features/products/margin";
import { VariantOffersList } from "@/features/products/variant-offers-list";
import { computeOrderEstimatedMargin } from "@/features/orders/order-margin";
import { VariantFormFields } from "@/features/products/variant-form-fields";
import { OrderItemsTable } from "@/features/orders/order-items-table";
import * as productsApi from "@/lib/api/products";
import { createTestWrapper } from "./test-utils";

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
          user={null}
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
          user={null}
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

  it("disables Sync stock now and renders Enable stock sync button in OfferExpandedRow when syncStockEnabled is false", () => {
    const Wrapper = createTestWrapper();
    const onToggleSyncStock = vi.fn();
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
          <OfferExpandedRow
            offer={offer}
            onPair={vi.fn()}
            onSyncStock={vi.fn()}
            onUnpair={vi.fn()}
            onToggleSyncStock={onToggleSyncStock}
          />
        </AuthProvider>
      </Wrapper>,
    );

    const syncNowButton = screen.getByRole("button", {
      name: /Sync stock now/i,
    }) as HTMLButtonElement;
    expect(syncNowButton.disabled).toBe(true);

    const enableButton = screen.getByRole("button", {
      name: /Enable stock sync/i,
    });
    fireEvent.click(enableButton);
    expect(onToggleSyncStock).toHaveBeenCalledWith(offer);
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
      listingsCount: 1,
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
