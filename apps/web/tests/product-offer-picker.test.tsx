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
import { ProductOfferPicker } from "@/features/products/product-offer-picker";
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
  listingsCount: 0,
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

describe("ProductOfferPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("distinguishes all-linked empty state, 3 link states, and submits a single bulk-pair request", async () => {
    const offerLinkedSame = makeOffer("off-1", "1001", "Offer Linked Same", {
      listingId: "list-1",
      variantId: "var-1",
      productId: "prod-1",
      productName: "Current Product",
      variantName: "256GB Silver",
      sku: "SKU-1",
      ean: null,
      syncStockEnabled: true,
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
            pageInfo: { nextCursor: null, hasNextPage: false },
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
          pageInfo: { nextCursor: null, hasNextPage: false },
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

    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <ProductOfferPicker
          productId="prod-1"
          variants={[variant]}
          marketplaceIntegrations={[integration]}
        />
      </Wrapper>,
    );

    expect(
      await screen.findByText("All fetched offers are already linked."),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show linked offers" }));

    expect(await screen.findByText("Offer Linked Same")).toBeTruthy();
    expect(screen.getByText("Already linked to this variant")).toBeTruthy();
    expect(screen.getByText("Linked to Other Product")).toBeTruthy();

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

    const showInactiveCheckbox = screen.getByRole("checkbox", {
      name: "Show ended & inactive",
    });
    fireEvent.click(showInactiveCheckbox);

    await waitFor(() => {
      expect(mockListMarketplaceOffers).toHaveBeenLastCalledWith(
        expect.objectContaining({
          publicationStatus: undefined,
        }),
        expect.anything(),
      );
    });
  });
});
