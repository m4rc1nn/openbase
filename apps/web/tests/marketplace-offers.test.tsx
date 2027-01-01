import {
  OfferLinkFilter,
  OfferSyncStatus,
  type MarketplaceOfferSummary,
} from "@openbase/contracts";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  buildMarketplaceOffersUrl,
  countActiveOfferFilters,
  parseMarketplaceOffersSearchParams,
} from "@/features/marketplace-offers/filters";
import { MarketplaceOffersTable } from "@/features/marketplace-offers/marketplace-offers-table";
import { MarketplaceOffersToolbar } from "@/features/marketplace-offers/marketplace-offers-toolbar";
import { OfferMobileCards } from "@/features/marketplace-offers/offer-mobile-cards";
import { createTestWrapper } from "./test-utils";

function makeOffer(
  overrides: Partial<MarketplaceOfferSummary> = {},
): MarketplaceOfferSummary {
  return {
    id: "offer-1",
    accountId: "acc-1",
    integrationId: "int-1",
    integrationName: "Allegro Sandbox",
    integrationProvider: "ALLEGRO",
    externalOfferId: "7782606620",
    externalUrl: "https://allegro.pl.allegrosandbox.pl/oferta/7782606620",
    name: "Apple iPhone 17 Pro 256GB",
    externalSku: "SKU-IP17",
    ean: "5901234567890",
    priceGross: "9990.00",
    currency: "PLN",
    availableStock: 10,
    publicationStatus: "ACTIVE",
    lastFetchedAt: "2026-11-28T12:00:00.000Z",
    linkedVariant: {
      listingId: "listing-1",
      variantId: "var-1",
      productId: "prod-1",
      productName: "Apple iPhone 17 Pro",
      variantName: "256GB Silver",
      sku: "SKU-IP17",
      ean: "5901234567890",
      syncStockEnabled: true,
      maxPublishedStock: null,
      requestedVersion: 2,
      lastSyncedStock: 10,
      lastSyncedVersion: 2,
      lastSyncedAt: "2026-11-28T12:00:00.000Z",
      lastSyncError: null,
      syncStatus: OfferSyncStatus.SYNCED,
    },
    ...overrides,
  };
}

describe("Marketplace Offers URL filters", () => {
  it("parses and builds Saved-Views-compatible URL query params", () => {
    const params = new URLSearchParams(
      "linkStatus=LINKED&syncStatus=FAILED&publicationStatus=ACTIVE&search=iphone&offerId=offer-1",
    );
    const parsed = parseMarketplaceOffersSearchParams(params);
    expect(parsed.offerId).toBe("offer-1");
    expect(parsed.filters).toEqual({
      linkStatus: OfferLinkFilter.LINKED,
      syncStatus: OfferSyncStatus.FAILED,
      publicationStatus: "ACTIVE",
      search: "iphone",
    });
    expect(countActiveOfferFilters(parsed.filters)).toBe(4);

    const cleared = buildMarketplaceOffersUrl("/marketplace-offers", params, {
      syncStatus: null,
      search: null,
    });
    expect(cleared).toBe(
      "/marketplace-offers?linkStatus=LINKED&publicationStatus=ACTIVE&offerId=offer-1",
    );

    const archived = parseMarketplaceOffersSearchParams(
      new URLSearchParams("publicationStatus=ARCHIVED"),
    );
    expect(archived.filters.publicationStatus).toBe("ARCHIVED");
  });
});

describe("MarketplaceOffersToolbar", () => {
  it("renders compact filter pills with inline counts and triggers filter changes", () => {
    const onFilterChange = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <MarketplaceOffersToolbar
        filters={{}}
        summary={{
          total: 10,
          linked: 7,
          unlinked: 3,
          syncPending: 2,
          syncFailed: 1,
        }}
        marketplaceIntegrations={[]}
        onFilterChange={onFilterChange}
        onClearFilters={vi.fn()}
      />,
      { wrapper },
    );

    // Pairing & sync tabs are directly visible in UnderlineTabBar
    fireEvent.click(screen.getByRole("button", { name: /sync errors/i }));
    expect(onFilterChange).toHaveBeenCalledWith(
      {
        linkStatus: OfferLinkFilter.LINKED,
        syncStatus: OfferSyncStatus.FAILED,
      },
      "push",
    );
  });
});

describe("MarketplaceOffersTable", () => {
  it("renders variant name in Product column without SKU, synced stock, or stock cap badge, and isolates interactive controls", () => {
    const onSyncListingStock = vi.fn();
    const onRequestUnpair = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    const linkedOffer = makeOffer({
      linkedVariant: {
        listingId: "listing-1",
        variantId: "var-1",
        productId: "prod-1",
        productName: "Apple iPhone 17 Pro",
        variantName: "256GB Silver",
        sku: "INTERNAL-SKU-ONLY",
        ean: "5901234567890",
        syncStockEnabled: true,
        maxPublishedStock: 5,
        requestedVersion: 2,
        lastSyncedStock: 10,
        lastSyncedVersion: 2,
        lastSyncedAt: "2026-11-28T12:00:00.000Z",
        lastSyncError: "Insufficient stock on channel",
        syncStatus: OfferSyncStatus.FAILED,
      },
    });
    const unlinkedOffer = makeOffer({
      id: "offer-2",
      externalOfferId: "9988776655",
      name: "USB-C Cable 2m",
      linkedVariant: null,
    });

    render(
      <MarketplaceOffersTable
        offers={[linkedOffer, unlinkedOffer]}
        totalCount={2}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onPairOffer={vi.fn()}
        onRequestUnpair={onRequestUnpair}
        onSyncListingStock={onSyncListingStock}
        isSyncingStock={false}
      />,
      { wrapper },
    );

    const table = within(screen.getByRole("table"));
    expect(table.getByRole("columnheader", { name: "Product" })).toBeDefined();

    // Subtitle shows integration name and SKU without external offer ID
    expect(table.getAllByText("Allegro Sandbox").length).toBeGreaterThan(0);
    expect(table.getAllByText("SKU: SKU-IP17").length).toBeGreaterThan(0);
    expect(table.queryByText("#7782606620")).toBeNull();

    // Linked product cross-links directly to variant workspace URL using variantName only
    const productLink = table.getByRole("link", {
      name: "256GB Silver",
    });
    expect(productLink.getAttribute("href")).toBe(
      "/products/prod-1?variantId=var-1",
    );
    expect(table.queryByText("Apple iPhone 17 Pro")).toBeNull();
    expect(table.queryByText("INTERNAL-SKU-ONLY")).toBeNull();
    expect(table.queryByText(/Synced:/i)).toBeNull();
    expect(table.queryByText(/Limit:/i)).toBeNull();

    // Sync error renders in the status cell without an expanded row
    expect(table.getByText("Insufficient stock on channel")).toBeDefined();

    expect(
      table
        .getAllByRole("link", { name: "Open on marketplace" })[0]
        ?.getAttribute("href"),
    ).toBe("https://allegro.pl.allegrosandbox.pl/oferta/7782606620");

    const syncButtons = table.getAllByRole("button", {
      name: "Sync stock now",
    });
    expect(syncButtons[0]).toBeDefined();
    if (syncButtons[0]) {
      fireEvent.click(syncButtons[0]);
    }
    expect(onSyncListingStock).toHaveBeenCalledWith(linkedOffer);

    fireEvent.click(
      table.getByRole("button", { name: "Operations for 7782606620" }),
    );
    expect(
      screen.getByRole("menuitem", { name: "Unlink offer" }),
    ).toBeDefined();
  });

  it("disables pairing and stock sync for ARCHIVED offers while keeping ENDED offers pairable", () => {
    const onPairOffer = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });
    const archivedOffer = makeOffer({
      id: "offer-archived",
      externalOfferId: "1111222233",
      name: "Archived Widget",
      publicationStatus: "ARCHIVED",
      linkedVariant: null,
    });
    const endedOffer = makeOffer({
      id: "offer-ended",
      externalOfferId: "4444555566",
      name: "Ended Widget",
      publicationStatus: "ENDED",
      linkedVariant: null,
    });

    render(
      <MarketplaceOffersTable
        offers={[archivedOffer, endedOffer]}
        totalCount={2}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onPairOffer={onPairOffer}
        onRequestUnpair={vi.fn()}
        onSyncListingStock={vi.fn()}
        isSyncingStock={false}
      />,
      { wrapper },
    );

    const table = within(screen.getByRole("table"));
    expect(table.getByText("Archived")).toBeDefined();
    expect(table.getByText("Ended")).toBeDefined();

    const pairButtons = table.getAllByRole("button", { name: "Pair" });
    expect(pairButtons).toHaveLength(2);
    expect(pairButtons[0]?.getAttribute("aria-disabled")).toBe("true");
    expect(pairButtons[1]?.getAttribute("aria-disabled")).toBeNull();

    if (pairButtons[0]) fireEvent.click(pairButtons[0]);
    expect(onPairOffer).not.toHaveBeenCalled();

    if (pairButtons[1]) fireEvent.click(pairButtons[1]);
    expect(onPairOffer).toHaveBeenCalledWith(endedOffer);
  });

  it("renders variantName without stock cap badge in OfferMobileCards and shows sync errors safely", () => {
    const wrapper = createTestWrapper({ locale: "en" });
    const offer = makeOffer({
      linkedVariant: {
        listingId: "listing-1",
        variantId: "var-1",
        productId: "prod-1",
        productName: "Apple iPhone 17 Pro",
        variantName: "256GB Silver",
        sku: "INTERNAL-SKU-ONLY",
        ean: null,
        syncStockEnabled: true,
        maxPublishedStock: 5,
        requestedVersion: 2,
        lastSyncedStock: 10,
        lastSyncedVersion: 2,
        lastSyncedAt: "2026-11-28T12:00:00.000Z",
        lastSyncError:
          "TypeError: Cannot read properties of undefined (reading 'stock') at sync.ts:42",
        syncStatus: OfferSyncStatus.FAILED,
      },
    });

    render(
      <OfferMobileCards
        offers={[offer]}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        onPairOffer={vi.fn()}
        onRequestUnpair={vi.fn()}
        onSyncListingStock={vi.fn()}
        isSyncingStock={false}
      />,
      { wrapper },
    );

    const productLink = screen.getByRole("link", { name: "256GB Silver" });
    expect(productLink.getAttribute("href")).toBe(
      "/products/prod-1?variantId=var-1",
    );
    expect(screen.getByText("Allegro Sandbox")).toBeDefined();
    expect(screen.getByText("SKU: SKU-IP17")).toBeDefined();
    expect(screen.queryByText(/ID:\s*7782606620/)).toBeNull();
    expect(screen.queryByText("Apple iPhone 17 Pro")).toBeNull();
    expect(screen.queryByText(/Limit:/i)).toBeNull();
    expect(screen.getByText("Technical details")).toBeDefined();
    expect(screen.getAllByText("Sync failed").length).toBeGreaterThan(0);
  });
});
