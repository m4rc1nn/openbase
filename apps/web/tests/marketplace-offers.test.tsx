import {
  IntegrationStatus,
  IntegrationType,
  OfferLinkFilter,
  OfferSyncStatus,
  type MarketplaceOfferSummary,
} from "@openbase/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  buildMarketplaceOffersUrl,
  countActiveOfferFilters,
  parseMarketplaceOffersSearchParams,
} from "@/features/marketplace-offers/filters";
import { MarketplaceOffersTable } from "@/features/marketplace-offers/marketplace-offers-table";
import { MarketplaceOffersToolbar } from "@/features/marketplace-offers/marketplace-offers-toolbar";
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
    const onTriggerSync = vi.fn();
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
        activeSyncIntegration={{
          id: "int-1",
          accountId: "acc-1",
          name: "Allegro Sandbox",
          type: IntegrationType.MARKETPLACE,
          provider: "ALLEGRO",
          status: IntegrationStatus.ACTIVE,
          config: {},
          createdAt: "2026-11-28T12:00:00.000Z",
          updatedAt: "2026-11-28T12:00:00.000Z",
        }}
        isSyncRunning={false}
        isTriggeringSync={false}
        onFilterChange={onFilterChange}
        onClearFilters={vi.fn()}
        onTriggerSync={onTriggerSync}
        onOpenAutoPairAll={vi.fn()}
      />,
      { wrapper },
    );

    // No top-level pairing underline tabs; pairing & sync filters live inside the Filters popover
    expect(screen.queryByRole("button", { name: /sync errors/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /filters/i }));
    fireEvent.click(screen.getByRole("button", { name: /sync errors/i }));
    expect(onFilterChange).toHaveBeenCalledWith(
      {
        linkStatus: OfferLinkFilter.LINKED,
        syncStatus: OfferSyncStatus.FAILED,
      },
      "push",
    );

    fireEvent.click(screen.getByRole("button", { name: /fetch offers/i }));
    expect(onTriggerSync).toHaveBeenCalledTimes(1);
  });
});

describe("MarketplaceOffersTable", () => {
  it("expands inline offer details on whole-row click, deep-links to variant, and isolates interactive controls", () => {
    const onOpenDetail = vi.fn();
    const onSyncListingStock = vi.fn();
    const onRequestUnpair = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    const linkedOffer = makeOffer();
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
        expandedOfferId="offer-2"
        renderExpandedRow={(offer) => (
          <div data-testid={`expanded-${offer.id}`}>Expanded {offer.name}</div>
        )}
        onOpenDetail={onOpenDetail}
        onPairOffer={vi.fn()}
        onRequestUnpair={onRequestUnpair}
        onSyncListingStock={onSyncListingStock}
        isSyncingStock={false}
      />,
      { wrapper },
    );

    // Inline expanded panel renders for the active offer
    expect(screen.getByTestId("expanded-offer-2")).toBeDefined();

    // Offer title is plain text and clicking the row expands it
    expect(
      screen.queryByRole("button", { name: "Apple iPhone 17 Pro 256GB" }),
    ).toBeNull();
    const offerRow = screen
      .getByText("Apple iPhone 17 Pro 256GB")
      .closest("tr");
    expect(offerRow).toBeTruthy();
    if (offerRow) {
      fireEvent.click(offerRow);
    }
    expect(onOpenDetail).toHaveBeenCalledWith("offer-1");

    // Linked product cross-links directly to variant workspace URL
    const productLink = screen.getByRole("link", {
      name: "Apple iPhone 17 Pro",
    });
    expect(productLink.getAttribute("href")).toBe(
      "/products/prod-1?variantId=var-1",
    );

    // Clicking inline actions or Operations menu does not fire whole-row expand again
    fireEvent.click(productLink);
    expect(onOpenDetail).toHaveBeenCalledTimes(1);

    expect(
      screen
        .getAllByRole("link", { name: "Open on marketplace" })[0]
        ?.getAttribute("href"),
    ).toBe("https://allegro.pl.allegrosandbox.pl/oferta/7782606620");

    const syncButtons = screen.getAllByRole("button", {
      name: "Sync stock now",
    });
    expect(syncButtons[0]).toBeDefined();
    if (syncButtons[0]) {
      fireEvent.click(syncButtons[0]);
    }
    expect(onSyncListingStock).toHaveBeenCalledWith(linkedOffer);
    expect(onOpenDetail).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Operations for 7782606620" }),
    );
    expect(onOpenDetail).toHaveBeenCalledTimes(1);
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
        onOpenDetail={vi.fn()}
        onPairOffer={onPairOffer}
        onRequestUnpair={vi.fn()}
        onSyncListingStock={vi.fn()}
        isSyncingStock={false}
      />,
      { wrapper },
    );

    expect(screen.getByText("Archived")).toBeDefined();
    expect(screen.getByText("Ended")).toBeDefined();

    const pairButtons = screen.getAllByRole("button", { name: "Pair" });
    expect(pairButtons).toHaveLength(2);
    expect(pairButtons[0]?.getAttribute("aria-disabled")).toBe("true");
    expect(pairButtons[1]?.getAttribute("aria-disabled")).toBeNull();

    if (pairButtons[0]) fireEvent.click(pairButtons[0]);
    expect(onPairOffer).not.toHaveBeenCalled();

    if (pairButtons[1]) fireEvent.click(pairButtons[1]);
    expect(onPairOffer).toHaveBeenCalledWith(endedOffer);
  });
});
