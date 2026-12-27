import {
  OfferSyncStatus,
  ProductStatus,
  type MarketplaceOfferSummary,
  type ProductSummary,
  type ProductVariant,
} from "@openbase/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PairOfferDialog } from "@/features/marketplace-offers/pair-offer-dialog";
import type * as MarketplaceOffersApi from "@/lib/api/marketplace-offers";
import type * as ProductsApi from "@/lib/api/products";
import { createTestWrapper } from "./test-utils";

const mockListProducts = vi.fn();
const mockPairMarketplaceOffer = vi.fn();
const mockBulkPairMarketplaceOffers = vi.fn();

vi.mock("@/lib/api/products", async (importOriginal) => {
  const actual = await importOriginal<typeof ProductsApi>();
  return {
    ...actual,
    listProducts: (...args: unknown[]) => mockListProducts(...args),
  };
});

vi.mock("@/lib/api/marketplace-offers", async (importOriginal) => {
  const actual = await importOriginal<typeof MarketplaceOffersApi>();
  return {
    ...actual,
    pairMarketplaceOffer: (...args: unknown[]) =>
      mockPairMarketplaceOffer(...args),
    bulkPairMarketplaceOffers: (...args: unknown[]) =>
      mockBulkPairMarketplaceOffers(...args),
  };
});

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
    externalUrl: null,
    name: "Cukierki Merci Petits Mleczne Niebieskie Czekolada Storck Oryginalne 125 g",
    externalSku: "_17232029937",
    ean: "5901234567890",
    priceGross: "13.49",
    currency: "PLN",
    availableStock: 12,
    publicationStatus: "ACTIVE",
    lastFetchedAt: "2026-11-28T12:00:00.000Z",
    linkedVariant: null,
    ...overrides,
  };
}

function makeProduct(
  index: number,
  overrides: Partial<ProductSummary> = {},
): ProductSummary {
  const variantId = `var-${index}`;
  const productId = `prod-${index}`;
  const variant: ProductVariant = {
    id: variantId,
    accountId: "acc-1",
    productId,
    sku: `SKU-${String(index).padStart(3, "0")}`,
    ean: null,
    name: `Variant ${String(index).padStart(3, "0")}`,
    priceGross: "19.99",
    purchasePriceGross: null,
    currency: "PLN",
    vatRate: "23.00",
    weightGrams: 150,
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
    listingsCount: index % 2 === 0 ? 1 : 0,
    usedInBundlesCount: 0,
    createdAt: "2026-11-28T12:00:00.000Z",
    updatedAt: "2026-11-28T12:00:00.000Z",
  };
  return {
    id: productId,
    accountId: "acc-1",
    name: `Product ${String(index).padStart(3, "0")}`,
    description: null,
    category: null,
    imageUrl: null,
    status: ProductStatus.ACTIVE,
    metadata: {},
    variants: [variant],
    createdAt: "2026-11-28T12:00:00.000Z",
    updatedAt: "2026-11-28T12:00:00.000Z",
    ...overrides,
  };
}

describe("PairOfferDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("supports >100 products/variants cursor pagination, ID deduplication, persistent selection across search, and localized labels", async () => {
    const allProducts = Array.from({ length: 120 }, (_, i) =>
      makeProduct(i + 1),
    );

    mockListProducts.mockImplementation(
      async (query: { cursor?: string; limit?: number; search?: string }) => {
        const searchTerm = query.search?.toLowerCase();
        const filtered = searchTerm
          ? allProducts.filter((p) => p.name.toLowerCase().includes(searchTerm))
          : allProducts;
        const offset = query.cursor ? Number(query.cursor) : 0;
        const limit = query.limit ?? 20;
        const start = offset > 0 ? Math.max(0, offset - 1) : 0;
        const slice = filtered.slice(start, offset + limit);
        const nextOffset = offset + limit;
        const hasMore = nextOffset < filtered.length;
        return {
          data: slice,
          pageInfo: {
            nextCursor: hasMore ? String(nextOffset) : null,
            hasMore,
          },
        };
      },
    );

    mockPairMarketplaceOffer.mockResolvedValue({
      offerId: "offer-1",
      variantId: "var-21",
      listingId: "listing-21",
    });

    const Wrapper = createTestWrapper({ locale: "en" });
    render(
      <Wrapper>
        <PairOfferDialog offer={makeOffer()} onClose={vi.fn()} />
      </Wrapper>,
    );

    expect(await screen.findByText(/Product 001/)).toBeTruthy();
    expect(mockListProducts).toHaveBeenCalledWith(
      expect.objectContaining({ status: ProductStatus.ACTIVE }),
      expect.anything(),
    );
    expect(screen.queryByText(/Product 021/)).toBeNull();

    // No hardcoded "Sellable:" or "OPENING_BALANCE"
    expect(screen.queryByText(/Sellable:/)).toBeNull();
    expect(screen.getAllByText("Available: 0").length).toBeGreaterThan(0);

    const scrollContainer = screen.getByTestId("entity-picker-scroll-list");
    expect(scrollContainer.className).toContain("overflow-x-hidden");
    scrollContainer.scrollTop = 240;

    // Load page 2 -> existing rows stay visible and scrollTop is preserved
    fireEvent.click(screen.getByRole("button", { name: "Load more products" }));
    expect(await screen.findByText(/Product 021/)).toBeTruthy();
    expect(screen.getByText(/Product 001/)).toBeTruthy();
    expect(screen.getAllByText(/Product 020/)).toHaveLength(1);
    expect(scrollContainer.scrollTop).toBe(240);

    // Select variant on page 2 -> scrollTop preserved
    fireEvent.click(screen.getByRole("button", { name: /Product 021/ }));
    expect(scrollContainer.scrollTop).toBe(240);
    expect(screen.getByText("Selected variant")).toBeTruthy();
    expect(screen.queryByText(/OPENING_BALANCE/)).toBeNull();

    // Debounced search beyond page 1 preserves selected variant and resets scrollTop to 0
    const searchInput = screen.getByPlaceholderText(
      "Search OpenBase products by name, SKU, or EAN…",
    );
    fireEvent.change(searchInput, { target: { value: "Product 118" } });
    expect(await screen.findByText(/Product 118/)).toBeTruthy();
    expect(scrollContainer.scrollTop).toBe(0);
    expect(screen.getByText("All 1 results loaded")).toBeTruthy();
    expect(screen.getByText("Selected variant")).toBeTruthy();

    // Submit still sends selected variant from page 2 even while filtered to Product 118
    fireEvent.click(screen.getByRole("button", { name: "Pair Variant" }));
    await waitFor(() => {
      expect(mockPairMarketplaceOffer).toHaveBeenCalledWith(
        "offer-1",
        expect.objectContaining({
          variantId: "var-21",
          syncStockEnabled: true,
          initializeLocalStock: true,
        }),
      );
    });
  });

  it("prevents stale search responses from overwriting newer results and handles loading/error/retry and long Polish names", async () => {
    let resolveStale!: (value: unknown) => void;
    const stalePromise = new Promise((resolve) => {
      resolveStale = resolve;
    });
    let callCount = 0;

    const longPolishProduct = makeProduct(1, {
      name: "Cukierki Merci Petits Mleczne Niebieskie Czekolada Storck Oryginalne 125 g Bardzo Długa Nazwa",
    });

    mockListProducts.mockImplementation(
      async (query: { search?: string; cursor?: string }) => {
        callCount += 1;
        if (callCount === 1) {
          throw new Error("Catalog load failed");
        }
        if (query.search === "stale") {
          return stalePromise;
        }
        if (query.search === "fresh") {
          return {
            data: [makeProduct(99, { name: "Fresh Catalog Product" })],
            pageInfo: { nextCursor: null, hasMore: false },
          };
        }
        if (query.cursor === "20") {
          throw new Error("Page 2 failed");
        }
        return {
          data: [longPolishProduct],
          pageInfo: { nextCursor: "20", hasMore: true },
        };
      },
    );

    const Wrapper = createTestWrapper({ locale: "en" });
    render(
      <Wrapper>
        <PairOfferDialog
          offer={makeOffer({
            linkedVariant: {
              listingId: "l-1",
              variantId: "var-other",
              productId: "prod-other",
              productName: "Other",
              variantName: "V",
              sku: "S",
              ean: null,
              syncStockEnabled: true,
              maxPublishedStock: null,
              requestedVersion: 0,
              lastSyncedStock: null,
              lastSyncedVersion: 0,
              lastSyncedAt: null,
              lastSyncError: null,
              syncStatus: OfferSyncStatus.SYNCED,
            },
          })}
          onClose={vi.fn()}
        />
      </Wrapper>,
    );

    // Initial error -> retry succeeds (raw message stays inside Technical details)
    expect(await screen.findByRole("alert")).toBeTruthy();
    const details = screen.getByText(/Catalog load failed/).closest("details");
    expect(details?.hasAttribute("open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    const longTitleEl = await screen.findByText(/Bardzo Długa Nazwa/);
    expect(longTitleEl.className).toContain("truncate");

    // Next page error keeps existing rows visible
    fireEvent.click(screen.getByRole("button", { name: "Load more products" }));
    expect(
      await screen.findByText("Could not load the next page."),
    ).toBeTruthy();
    expect(screen.getByText(/Bardzo Długa Nazwa/)).toBeTruthy();

    // Stale search superseded by fresh search
    const searchInput = screen.getByPlaceholderText(
      "Search OpenBase products by name, SKU, or EAN…",
    );
    fireEvent.change(searchInput, { target: { value: "stale" } });
    await waitFor(() => {
      expect(mockListProducts).toHaveBeenCalledWith(
        expect.objectContaining({ search: "stale" }),
        expect.anything(),
      );
    });

    fireEvent.change(searchInput, { target: { value: "fresh" } });
    expect(await screen.findByText(/Fresh Catalog Product/)).toBeTruthy();

    resolveStale({
      data: [makeProduct(88, { name: "Stale Catalog Product" })],
      pageInfo: { nextCursor: null, hasMore: false },
    });

    await waitFor(() => {
      expect(screen.getByText(/Fresh Catalog Product/)).toBeTruthy();
      expect(screen.queryByText(/Stale Catalog Product/)).toBeNull();
    });
  });
});
