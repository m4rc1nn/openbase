import {
  IntegrationStatus,
  IntegrationType,
  OfferSyncStatus,
  type Integration,
  type MarketplaceOfferSummary,
  type ProductVariant,
} from "@openbase/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VariantOfferPickerDialog } from "@/features/products/variant-offer-picker-dialog";
import type * as MarketplaceOffersApi from "@/lib/api/marketplace-offers";
import { createTestWrapper } from "./test-utils";

const mockListMarketplaceOffers = vi.fn();
const mockBulkPairMarketplaceOffers = vi.fn();

vi.mock("@/lib/api/marketplace-offers", async (importOriginal) => {
  const actual = await importOriginal<typeof MarketplaceOffersApi>();
  return {
    ...actual,
    listMarketplaceOffers: (...args: unknown[]) =>
      mockListMarketplaceOffers(...args),
    bulkPairMarketplaceOffers: (...args: unknown[]) =>
      mockBulkPairMarketplaceOffers(...args),
  };
});

const integration: Integration = {
  id: "int-1",
  accountId: "acc-1",
  name: "Allegro Sandbox",
  type: IntegrationType.MARKETPLACE,
  provider: "ALLEGRO",
  status: IntegrationStatus.ACTIVE,
  config: {},
  lastSyncAt: null,
  createdAt: "2026-11-28T12:00:00.000Z",
  updatedAt: "2026-11-28T12:00:00.000Z",
};

const variant: ProductVariant = {
  id: "var-1",
  accountId: "acc-1",
  productId: "prod-1",
  sku: "SKU-1",
  ean: "5901234567890",
  name: "256GB Silver",
  priceGross: "9990.00",
  purchasePriceGross: null,
  currency: "PLN",
  vatRate: "23.00",
  weightGrams: 200,
  lengthMm: null,
  widthMm: null,
  heightMm: null,
  attributes: {},
  aggregateRevision: 0,
  totalOnHand: 0,
  totalReserved: 0,
  totalUnreserved: 0,
  totalSellable: 0,
  safetyStock: 0,
  plannedIncomingQuantity: 0,
  sold30d: 0,
  nearExpiryQuantity: 0,
  listingsCount: 0,
  usedInBundlesCount: 0,
  createdAt: "2026-11-28T12:00:00.000Z",
  updatedAt: "2026-11-28T12:00:00.000Z",
};

function makeOffer(
  id: string,
  externalOfferId: string,
  title: string,
  linkedVariant: MarketplaceOfferSummary["linkedVariant"],
): MarketplaceOfferSummary {
  return {
    id,
    accountId: "acc-1",
    integrationId: "int-1",
    integrationName: "Allegro Sandbox",
    integrationProvider: "ALLEGRO",
    externalOfferId,
    externalUrl: null,
    name: title,
    externalSku: null,
    ean: null,
    priceGross: "100.00",
    currency: "PLN",
    availableStock: 25,
    publicationStatus: "ACTIVE",
    imageUrl: null,
    lastFetchedAt: "2026-11-28T12:00:00.000Z",
    linkedVariant,
  };
}

describe("VariantOfferPickerDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scopes pairing strictly to the target variant, handles link states, and submits a single bulk-pair request", async () => {
    const offerLinkedSame = makeOffer("off-1", "1001", "Offer Linked Same", {
      listingId: "list-1",
      variantId: "var-1",
      productId: "prod-1",
      productName: "Current Product",
      variantName: "256GB Silver",
      sku: "SKU-1",
      ean: null,
      syncStockEnabled: true,
      maxPublishedStock: null,
      requestedVersion: 0,
      lastSyncedStock: null,
      lastSyncedVersion: 0,
      lastSyncedAt: null,
      lastSyncError: null,
      syncStatus: OfferSyncStatus.PENDING,
    });
    const offerLinkedOther = makeOffer("off-2", "1002", "Offer Linked Other", {
      listingId: "list-2",
      variantId: "var-2",
      productId: "prod-2",
      productName: "Other Product",
      variantName: "512GB",
      sku: "SKU-2",
      ean: null,
      syncStockEnabled: true,
      maxPublishedStock: null,
      requestedVersion: 0,
      lastSyncedStock: null,
      lastSyncedVersion: 0,
      lastSyncedAt: null,
      lastSyncError: null,
      syncStatus: OfferSyncStatus.PENDING,
    });
    const offerUnlinked1 = makeOffer("off-3", "1003", "Unlinked Offer A", null);
    const offerUnlinked2 = makeOffer("off-4", "1004", "Unlinked Offer B", null);

    mockListMarketplaceOffers.mockImplementation(
      async (query: { linkStatus?: string }) => {
        if (query.linkStatus === "UNLINKED") {
          return {
            data: [],
            summary: {
              total: 4,
              linked: 4,
              unlinked: 0,
              syncPending: 0,
              syncFailed: 0,
            },
            pageInfo: { nextCursor: null, hasMore: false },
          };
        }
        return {
          data: [
            offerLinkedSame,
            offerLinkedOther,
            offerUnlinked1,
            offerUnlinked2,
          ],
          summary: {
            total: 4,
            linked: 2,
            unlinked: 2,
            syncPending: 0,
            syncFailed: 0,
          },
          pageInfo: { nextCursor: null, hasMore: false },
        };
      },
    );

    mockBulkPairMarketplaceOffers.mockResolvedValue({
      linkedCount: 2,
      alreadyLinkedCount: 0,
      conflictCount: 0,
      failedCount: 0,
      stockInitialized: true,
      initializedFromOfferId: "off-3",
      results: [
        { offerId: "off-3", status: "linked", listingId: "l-3" },
        { offerId: "off-4", status: "linked", listingId: "l-4" },
      ],
    });

    const onOpenChange = vi.fn();
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <VariantOfferPickerDialog
          open
          productId="prod-1"
          productName="Current Product"
          variant={variant}
          marketplaceIntegrations={[integration]}
          onOpenChange={onOpenChange}
        />
      </Wrapper>,
    );

    expect(screen.getByText(/256GB Silver/)).toBeTruthy();
    expect(screen.getByText(/SKU: SKU-1/)).toBeTruthy();

    expect(
      await screen.findByText("All fetched offers are already linked."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show linked offers" }));

    expect(await screen.findByText("Offer Linked Same")).toBeTruthy();
    expect(screen.getByText("This variant")).toBeTruthy();
    expect(screen.getByText("Linked to Other Product (SKU-2)")).toBeTruthy();

    const sameCheckbox = screen.getByRole("checkbox", {
      name: "Offer Linked Same",
    });
    const otherCheckbox = screen.getByRole("checkbox", {
      name: "Offer Linked Other",
    });
    const unlinkedACheckbox = screen.getByRole("checkbox", {
      name: "Unlinked Offer A",
    });
    const unlinkedBCheckbox = screen.getByRole("checkbox", {
      name: "Unlinked Offer B",
    });

    expect(sameCheckbox.getAttribute("aria-disabled")).toBe("true");
    expect(otherCheckbox.getAttribute("aria-disabled")).toBe("true");

    fireEvent.click(unlinkedACheckbox);
    fireEvent.click(unlinkedBCheckbox);

    const submitBtn = screen.getByRole("button", {
      name: "Link selected (2)",
    });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockBulkPairMarketplaceOffers).toHaveBeenCalledTimes(1);
    });
    expect(mockBulkPairMarketplaceOffers).toHaveBeenCalledWith(
      expect.objectContaining({
        variantId: "var-1",
        offerIds: ["off-3", "off-4"],
        syncStockEnabled: true,
        initializeLocalStockFromOfferId: "off-3",
      }),
    );

    expect(mockListMarketplaceOffers).toHaveBeenCalledWith(
      expect.objectContaining({
        publicationStatus: "ACTIVE",
      }),
      expect.anything(),
    );
  });

  it("supports >100 offers cursor pagination, ID deduplication, multi-page selection persistence, and scroll preservation", async () => {
    const allOffers = Array.from({ length: 120 }, (_, i) =>
      makeOffer(
        `off-${i + 1}`,
        String(10000 + i + 1),
        `Offer ${String(i + 1).padStart(3, "0")}`,
        null,
      ),
    );

    mockListMarketplaceOffers.mockImplementation(
      async (query: { cursor?: string; limit?: number; search?: string }) => {
        const searchTerm = query.search?.toLowerCase();
        const filtered = searchTerm
          ? allOffers.filter((o) => o.name.toLowerCase().includes(searchTerm))
          : allOffers;
        const offset = query.cursor ? Number(query.cursor) : 0;
        const limit = query.limit ?? 20;
        // Include 1 overlapping item on page 2 to verify deduplication by id
        const start = offset > 0 ? Math.max(0, offset - 1) : 0;
        const slice = filtered.slice(start, offset + limit);
        const nextOffset = offset + limit;
        const hasMore = nextOffset < filtered.length;
        return {
          data: slice,
          summary: {
            total: filtered.length,
            linked: 0,
            unlinked: filtered.length,
            syncPending: 0,
            syncFailed: 0,
          },
          pageInfo: {
            nextCursor: hasMore ? String(nextOffset) : null,
            hasMore,
          },
        };
      },
    );

    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <VariantOfferPickerDialog
          open
          productId="prod-1"
          productName="Current Product"
          variant={variant}
          marketplaceIntegrations={[integration]}
          onOpenChange={vi.fn()}
        />
      </Wrapper>,
    );

    expect(await screen.findByText("Offer 001")).toBeTruthy();
    expect(screen.queryByText("Offer 021")).toBeNull();

    const scrollContainer = screen.getByTestId("entity-picker-scroll-list");
    scrollContainer.scrollTop = 320;

    // Select on page 1 — scroll position must remain preserved
    fireEvent.click(screen.getByRole("checkbox", { name: "Offer 001" }));
    expect(scrollContainer.scrollTop).toBe(320);

    // Load page 2 — existing rows stay visible and scroll position is preserved
    fireEvent.click(screen.getByRole("button", { name: "Load more offers" }));
    expect(await screen.findByText("Offer 021")).toBeTruthy();
    expect(screen.getByText("Offer 001")).toBeTruthy();
    expect(screen.getAllByText("Offer 020")).toHaveLength(1);
    expect(scrollContainer.scrollTop).toBe(320);

    // Select on page 2
    fireEvent.click(screen.getByRole("checkbox", { name: "Offer 021" }));
    expect(screen.getByText("2 offer(s) selected")).toBeTruthy();

    // Debounced search beyond page 1 preserves selections and resets scrollTop to 0
    const searchInput = screen.getByPlaceholderText(
      "Search fetched offers by title, ID, SKU, or EAN…",
    );
    fireEvent.change(searchInput, { target: { value: "Offer 115" } });

    expect(await screen.findByText("Offer 115")).toBeTruthy();
    expect(screen.getByText("2 offer(s) selected")).toBeTruthy();
    expect(scrollContainer.scrollTop).toBe(0);
    expect(screen.getByText("All 1 results loaded")).toBeTruthy();

    // Clear search -> selections still preserved and visible when rows reappear
    fireEvent.change(searchInput, { target: { value: "" } });
    expect(await screen.findByText("Offer 001")).toBeTruthy();
    expect(
      screen
        .getByRole("checkbox", { name: "Offer 001" })
        .getAttribute("aria-checked"),
    ).toBe("true");

    // Explicit clear selection
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByText("2 offer(s) selected")).toBeNull();
  });

  it("prevents stale search responses from overwriting newer search results and handles loading/error/retry states", async () => {
    let resolveStale!: (value: unknown) => void;
    const stalePromise = new Promise((resolve) => {
      resolveStale = resolve;
    });
    let callCount = 0;

    mockListMarketplaceOffers.mockImplementation(
      async (query: { search?: string; cursor?: string }) => {
        callCount += 1;
        if (callCount === 1) {
          throw new Error("Initial network failure");
        }
        if (query.search === "stale") {
          return stalePromise;
        }
        if (query.search === "fresh") {
          return {
            data: [makeOffer("off-fresh", "9991", "Fresh Offer Result", null)],
            summary: {
              total: 1,
              linked: 0,
              unlinked: 1,
              syncPending: 0,
              syncFailed: 0,
            },
            pageInfo: { nextCursor: null, hasMore: false },
          };
        }
        if (query.cursor === "20") {
          throw new Error("Next page failure");
        }
        return {
          data: [makeOffer("off-1", "1001", "Page 1 Offer", null)],
          summary: {
            total: 2,
            linked: 0,
            unlinked: 2,
            syncPending: 0,
            syncFailed: 0,
          },
          pageInfo: { nextCursor: "20", hasMore: true },
        };
      },
    );

    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <VariantOfferPickerDialog
          open
          productId="prod-1"
          productName="Current Product"
          variant={variant}
          marketplaceIntegrations={[integration]}
          onOpenChange={vi.fn()}
        />
      </Wrapper>,
    );

    // Initial error -> retry succeeds (raw message stays inside Technical details)
    expect(await screen.findByRole("alert")).toBeTruthy();
    const details = screen
      .getByText(/Initial network failure/)
      .closest("details");
    expect(details?.hasAttribute("open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Page 1 Offer")).toBeTruthy();

    // Next-page error keeps existing rows visible and preserves scrollTop on retry
    const scrollContainer = screen.getByTestId("entity-picker-scroll-list");
    scrollContainer.scrollTop = 180;
    fireEvent.click(screen.getByRole("button", { name: "Load more offers" }));
    expect(
      await screen.findByText("Could not load the next page."),
    ).toBeTruthy();
    expect(screen.getByText("Page 1 Offer")).toBeTruthy();
    expect(scrollContainer.scrollTop).toBe(180);

    // Trigger stale search then immediately supersede with fresh search
    const searchInput = screen.getByPlaceholderText(
      "Search fetched offers by title, ID, SKU, or EAN…",
    );
    fireEvent.change(searchInput, { target: { value: "stale" } });
    await waitFor(() => {
      expect(mockListMarketplaceOffers).toHaveBeenCalledWith(
        expect.objectContaining({ search: "stale" }),
        expect.anything(),
      );
    });

    fireEvent.change(searchInput, { target: { value: "fresh" } });
    expect(await screen.findByText("Fresh Offer Result")).toBeTruthy();

    // Resolve stale request after fresh request -> must never overwrite fresh results
    resolveStale({
      data: [makeOffer("off-stale", "8888", "Stale Offer Result", null)],
      summary: {
        total: 1,
        linked: 0,
        unlinked: 1,
        syncPending: 0,
        syncFailed: 0,
      },
      pageInfo: { nextCursor: null, hasMore: false },
    });

    await waitFor(() => {
      expect(screen.getByText("Fresh Offer Result")).toBeTruthy();
      expect(screen.queryByText("Stale Offer Result")).toBeNull();
    });
  });

  it("keeps selected offer visible with explanation when it becomes linked or inactive and excludes it from submission and stock init", async () => {
    let toggleLinked = false;
    const targetOffer = makeOffer("off-10", "1010", "Target Offer 10", null);
    const otherOffer = makeOffer("off-11", "1011", "Valid Offer 11", null);

    mockListMarketplaceOffers.mockImplementation(async () => ({
      data: [
        toggleLinked
          ? {
              ...targetOffer,
              linkedVariant: {
                listingId: "l-99",
                variantId: "var-other",
                productId: "prod-other",
                productName:
                  "Cukierki Merci Petits Mleczne Niebieskie Czekolada Storck Oryginalne 125 g Bardzo Długa Nazwa Produktu",
                variantName: "125 g",
                sku: "_17232029937_SUPER_LONG_SKU_IDENTIFIER_FOR_OVERFLOW_TEST",
                ean: null,
                syncStockEnabled: true,
                maxPublishedStock: null,
                requestedVersion: 0,
                lastSyncedStock: null,
                lastSyncedVersion: 0,
                lastSyncedAt: null,
                lastSyncError: null,
                syncStatus: OfferSyncStatus.PENDING,
              },
            }
          : targetOffer,
        otherOffer,
      ],
      summary: {
        total: 2,
        linked: toggleLinked ? 1 : 0,
        unlinked: toggleLinked ? 1 : 2,
        syncPending: 0,
        syncFailed: 0,
      },
      pageInfo: { nextCursor: null, hasMore: false },
    }));

    mockBulkPairMarketplaceOffers.mockResolvedValue({
      linkedCount: 1,
      alreadyLinkedCount: 0,
      conflictCount: 0,
      failedCount: 0,
      stockInitialized: true,
      initializedFromOfferId: "off-11",
      results: [{ offerId: "off-11", status: "linked", listingId: "l-11" }],
    });

    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <VariantOfferPickerDialog
          open
          productId="prod-1"
          productName="Current Product"
          variant={variant}
          marketplaceIntegrations={[integration]}
          onOpenChange={vi.fn()}
        />
      </Wrapper>,
    );

    expect(await screen.findByText("Target Offer 10")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Target Offer 10" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Valid Offer 11" }));

    // Simulate Target Offer 10 becoming linked when toggling "Show already linked"
    toggleLinked = true;
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Show already linked" }),
    );

    // Long Polish linked description uses truncation instead of horizontal overflow
    const linkedDescription = await screen.findByText(
      /Linked to Cukierki Merci Petits Mleczne Niebieskie/,
    );
    expect(linkedDescription.className).toContain("truncate");
    expect(screen.getByTestId("entity-picker-scroll-list").className).toContain(
      "overflow-x-hidden",
    );

    // Selection summary keeps both visible and explains why 1 cannot be submitted
    expect(screen.getByText("2 offer(s) selected")).toBeTruthy();
    expect(
      screen.getByText(
        "1 selected offer(s) are already linked or inactive and will not be submitted.",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Link selected (1)" }));
    await waitFor(() => {
      expect(mockBulkPairMarketplaceOffers).toHaveBeenCalledWith(
        expect.objectContaining({
          offerIds: ["off-11"],
        }),
      );
    });
  });
});
