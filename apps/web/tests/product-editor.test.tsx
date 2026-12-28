import {
  IntegrationStatus,
  IntegrationType,
  ProductStatus,
  type ProductDetailResponse,
} from "@openbase/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "@/lib/api";
import { ProductEditor } from "@/features/products/product-editor";
import { VariantFormDialog } from "@/features/products/variant-form-dialog";
import { createTestWrapper } from "./test-utils";

const mockReplace = vi.fn();
const mockPush = vi.fn();
const mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush }),
  usePathname: () => "/products/prod-1",
  useSearchParams: () => mockSearchParams,
}));

const mockGetProductDetail = vi.fn();
const mockCreateProductVariant = vi.fn();
const mockListIntegrations = vi.fn();
const mockListInventoryReservations = vi.fn();
const mockListInventoryMovements = vi.fn();
const mockListInventoryLots = vi.fn();

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    getProductDetail: (...args: unknown[]) => mockGetProductDetail(...args),
    createProductVariant: (...args: unknown[]) =>
      mockCreateProductVariant(...args),
    listIntegrations: (...args: unknown[]) => mockListIntegrations(...args),
    listInventoryReservations: (...args: unknown[]) =>
      mockListInventoryReservations(...args),
    listInventoryMovements: (...args: unknown[]) =>
      mockListInventoryMovements(...args),
    listInventoryLots: (...args: unknown[]) => mockListInventoryLots(...args),
  };
});

const sampleDetail: ProductDetailResponse = {
  product: {
    id: "prod-1",
    accountId: "acc-1",
    name: "Nike Dri-FIT T-Shirt",
    description: "Breathable running tee",
    category: "Apparel",
    imageUrl: null,
    status: ProductStatus.ACTIVE,
    metadata: {},
    variants: [
      {
        id: "var-1",
        accountId: "acc-1",
        productId: "prod-1",
        sku: "NIKE-BLK-M",
        ean: "5901234567890",
        name: "Black / M",
        imageUrl: null,
        priceGross: "29.99",
        purchasePriceGross: null,
        currency: "EUR",
        vatRate: "23.00",
        weightGrams: 180,
        lengthMm: null,
        widthMm: null,
        heightMm: null,
        attributes: {
          color: { name: "Color", value: "Black" },
          size: { name: "Size", value: "M" },
        },
        aggregateRevision: 2,
        totalOnHand: 25,
        totalReserved: 5,
        totalUnreserved: 20,
        totalSellable: 20,
        plannedIncomingQuantity: 0,
        sold30d: 0,
        nearExpiryQuantity: 0,
        listingsCount: 1,
        usedInBundlesCount: 0,
        createdAt: "2026-11-28T12:00:00.000Z",
        updatedAt: "2026-11-28T12:00:00.000Z",
      },
      {
        id: "var-2",
        accountId: "acc-1",
        productId: "prod-1",
        sku: "NIKE-BLK-L",
        ean: null,
        name: "Black / L",
        imageUrl: null,
        priceGross: "29.99",
        purchasePriceGross: null,
        currency: "EUR",
        vatRate: "23.00",
        weightGrams: 190,
        lengthMm: null,
        widthMm: null,
        heightMm: null,
        attributes: {
          color: { name: "Color", value: "Black" },
          size: { name: "Size", value: "L" },
        },
        aggregateRevision: 1,
        totalOnHand: 12,
        totalReserved: 0,
        totalUnreserved: 12,
        totalSellable: 12,
        plannedIncomingQuantity: 0,
        sold30d: 0,
        nearExpiryQuantity: 0,
        listingsCount: 1,
        usedInBundlesCount: 0,
        createdAt: "2026-11-28T12:05:00.000Z",
        updatedAt: "2026-11-28T12:05:00.000Z",
      },
    ],
    linkedIntegrations: [],
    createdAt: "2026-11-28T12:00:00.000Z",
    updatedAt: "2026-11-28T12:00:00.000Z",
  },
  listings: [
    {
      id: "list-1",
      accountId: "acc-1",
      variantId: "var-1",
      integrationId: "int-1",
      integrationName: "Allegro Main",
      integrationProvider: "ALLEGRO",
      externalOfferId: "OFF-M-123",
      externalSku: "NIKE-BLK-M",
      offerTitle: "Nike Dri-FIT Black M",
      offerImageUrl: null,
      offerPriceGross: "29.99",
      offerCurrency: "EUR",
      offerPublicationStatus: "ACTIVE",
      offerAvailableStock: 20,
      offerExternalUrl: "https://allegro.pl/oferta/OFF-M-123",
      offerEan: null,
      syncStockEnabled: true,
      maxPublishedStock: null,
      requestedVersion: 2,
      lastSyncedVersion: 2,
      lastSyncedStock: 20,
      lastSyncedAt: "2026-11-29T10:00:00.000Z",
      lastSyncError: null,
      createdAt: "2026-11-28T12:00:00.000Z",
      updatedAt: "2026-11-29T10:00:00.000Z",
    },
    {
      id: "list-2",
      accountId: "acc-1",
      variantId: "var-2",
      integrationId: "int-1",
      integrationName: "Allegro Main",
      integrationProvider: "ALLEGRO",
      externalOfferId: "OFF-L-789",
      externalSku: "NIKE-BLK-L",
      offerTitle: "Nike Dri-FIT Black L",
      offerImageUrl: null,
      offerPriceGross: "29.99",
      offerCurrency: "EUR",
      offerPublicationStatus: "ACTIVE",
      offerAvailableStock: 12,
      offerExternalUrl: "https://allegro.pl/oferta/OFF-L-789",
      offerEan: null,
      syncStockEnabled: true,
      maxPublishedStock: null,
      requestedVersion: 1,
      lastSyncedVersion: 1,
      lastSyncedStock: 12,
      lastSyncedAt: "2026-11-29T10:00:00.000Z",
      lastSyncError: null,
      createdAt: "2026-11-28T12:05:00.000Z",
      updatedAt: "2026-11-29T10:00:00.000Z",
    },
  ],
};

describe("ProductEditor (Product Core + Variant Workspace)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.delete("variantId");
    mockGetProductDetail.mockResolvedValue(sampleDetail);
    mockListIntegrations.mockResolvedValue({
      data: [
        {
          id: "int-1",
          accountId: "acc-1",
          name: "Allegro Main",
          type: IntegrationType.MARKETPLACE,
          provider: "ALLEGRO",
          status: IntegrationStatus.ACTIVE,
          config: {},
          lastSyncAt: null,
          createdAt: "2026-11-28T12:00:00.000Z",
          updatedAt: "2026-11-28T12:00:00.000Z",
        },
      ],
    });
    mockListInventoryReservations.mockResolvedValue({ data: [] });
    mockListInventoryLots.mockResolvedValue({ data: [] });
    mockListInventoryMovements.mockResolvedValue({
      data: [],
      pageInfo: { nextCursor: null, hasMore: false, limit: 10 },
    });
  });

  it("defaults to Details & Parameters with KEY->NAME->VALUE attributes, preserves variant identity across tabs, isolates variant offers, and creates a variant", async () => {
    mockCreateProductVariant.mockResolvedValue({
      ...sampleDetail.product.variants[0],
      id: "var-3",
      sku: "NIKE-BLK-XL",
      name: "Black / XL",
      totalOnHand: 15,
      totalSellable: 15,
    });

    const Wrapper = createTestWrapper({ locale: "en" });
    render(
      <Wrapper>
        <ProductEditor productId="prod-1" />
      </Wrapper>,
    );

    expect(await screen.findByText("Nike Dri-FIT T-Shirt")).toBeTruthy();
    expect(screen.queryByText(/MAIN/)).toBeNull();

    // Default tab is Details & Parameters with persistent variant identity header
    const detailsTab = screen.getByRole("button", {
      name: "Details & Parameters",
    });
    expect(detailsTab.getAttribute("aria-pressed")).toBe("true");
    const paramsToggle = screen.getByRole("button", {
      name: /Optional Parameters/i,
    });
    expect(paramsToggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(paramsToggle);
    expect(paramsToggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByDisplayValue("color")).toBeTruthy();
    expect(screen.getByDisplayValue("Black")).toBeTruthy();

    // Switch to Stock & History tab -> syncs URL param ?tab=stock
    fireEvent.click(screen.getByRole("button", { name: "Stock & History" }));
    expect(mockReplace).toHaveBeenCalledWith("/products/prod-1?tab=stock", {
      scroll: false,
    });

    // Switch to Connected Offers tab -> active variant displays only its own offer
    fireEvent.click(
      screen.getByRole("button", { name: "Connected Offers (1)" }),
    );
    expect(mockReplace).toHaveBeenCalledWith("/products/prod-1?tab=offers", {
      scroll: false,
    });

    // Manually update mockSearchParams & rerender or check tab when on offers
    mockSearchParams.set("tab", "offers");
    render(
      <Wrapper>
        <ProductEditor productId="prod-1" />
      </Wrapper>,
    );
    expect(await screen.findByText("Nike Dri-FIT Black M")).toBeTruthy();
    expect(screen.queryByText("Nike Dri-FIT Black L")).toBeNull();

    // Clicking variant 2 updates URL query param
    const variantTwoBtn = screen.getAllByRole("button", {
      name: /Black \/ L/i,
    })[0];
    expect(variantTwoBtn).toBeDefined();
    if (variantTwoBtn) {
      fireEvent.click(variantTwoBtn);
    }
    expect(mockReplace).toHaveBeenCalledWith(
      "/products/prod-1?tab=offers&variantId=var-2",
      { scroll: false },
    );

    // Adding a new variant via Add Variant modal
    const addVariantBtn = screen.getAllByRole("button", {
      name: /add variant/i,
    })[0];
    expect(addVariantBtn).toBeDefined();
    if (addVariantBtn) {
      fireEvent.click(addVariantBtn);
    }

    const nameInput = await screen.findByLabelText("Variant name", {
      selector: "#variant-dialog-name",
    });
    const skuInput = screen.getByLabelText("SKU", {
      selector: "#variant-dialog-sku",
    });
    const priceInput = screen.getByLabelText("Gross price", {
      selector: "#variant-dialog-price",
    });
    const stockInput = screen.getByLabelText(
      "Initial stock (opening balance)",
      {
        selector: "#variant-dialog-initial-stock",
      },
    );

    fireEvent.change(nameInput, { target: { value: "Black / XL" } });
    fireEvent.change(skuInput, { target: { value: "NIKE-BLK-XL" } });
    fireEvent.change(priceInput, { target: { value: "34.99" } });
    fireEvent.change(stockInput, { target: { value: "15" } });

    const expiryInput = await screen.findByLabelText(
      "Initial stock expiry date (optional)",
      {
        selector: "#variant-dialog-initial-stock-expiry",
      },
    );
    fireEvent.change(expiryInput, { target: { value: "2027-02-01" } });

    const submitButtons = screen.getAllByRole("button", {
      name: "Add Variant",
    });
    const dialogSubmit = submitButtons[submitButtons.length - 1];
    expect(dialogSubmit).toBeDefined();
    if (dialogSubmit) {
      fireEvent.click(dialogSubmit);
    }

    await waitFor(() => {
      expect(mockCreateProductVariant).toHaveBeenCalledWith(
        "prod-1",
        expect.objectContaining({
          name: "Black / XL",
          sku: "NIKE-BLK-XL",
          priceGross: 34.99,
          initialStock: 15,
          initialStockExpiresAt: "2027-02-01",
        }),
      );
    });
  });

  it("opens clean pre-filled duplicate variant modal with cleared EAN, stock 0, and unlocked live auto-SKU", async () => {
    const sourceVariant = sampleDetail.product.variants[0];
    expect(sourceVariant).toBeDefined();
    if (!sourceVariant) return;

    mockCreateProductVariant.mockResolvedValueOnce({
      ...sourceVariant,
      id: "var-dup",
      name: "Black / XXL",
      sku: "NIKE-DRI-FIT-T-SHIRT-BLACK-XXL",
      ean: null,
      totalOnHand: 0,
      totalSellable: 0,
    });

    const onSaved = vi.fn();
    const Wrapper = createTestWrapper({ locale: "en" });
    render(
      <Wrapper>
        <VariantFormDialog
          open
          productId="prod-1"
          productName="Nike Dri-FIT T-Shirt"
          duplicateSource={sourceVariant}
          existingSkus={sampleDetail.product.variants.map((v) => v.sku)}
          onOpenChange={vi.fn()}
          onSaved={onSaved}
        />
      </Wrapper>,
    );

    expect(
      screen.getByRole("heading", { name: "Duplicate Variant" }),
    ).toBeTruthy();
    expect(screen.queryByText(/copied prices|skopiowano ceny/i)).toBeNull();

    const nameInput = screen.getByLabelText("Variant name", {
      selector: "#variant-dialog-name",
    }) as HTMLInputElement;
    const skuInput = screen.getByLabelText("SKU", {
      selector: "#variant-dialog-sku",
    }) as HTMLInputElement;
    const eanInput = screen.getByLabelText("EAN (optional)", {
      selector: "#variant-dialog-ean",
    }) as HTMLInputElement;
    const priceInput = screen.getByLabelText("Gross price", {
      selector: "#variant-dialog-price",
    }) as HTMLInputElement;
    const stockInput = screen.getByLabelText(
      "Initial stock (opening balance)",
      { selector: "#variant-dialog-initial-stock" },
    ) as HTMLInputElement;

    // Pre-filled source metadata, reset unique/stock fields, unlocked auto-SKU
    expect(nameInput.value).toBe(sourceVariant.name);
    expect(priceInput.value).toBe(sourceVariant.priceGross);
    expect(eanInput.value).toBe("");
    expect(stockInput.value).toBe("0");
    expect(skuInput.disabled).toBe(false);
    expect(skuInput.readOnly).toBe(false);
    expect(skuInput.value).toBe("NIKE-DRI-FIT-T-SHIRT-BLACK-M");

    // Changing variant name live-updates unedited SKU
    fireEvent.change(nameInput, { target: { value: "Black / XXL" } });
    expect(skuInput.value).toBe("NIKE-DRI-FIT-T-SHIRT-BLACK-XXL");

    // Manual override unlocks & stops live overwriting
    fireEvent.change(skuInput, { target: { value: "CUSTOM-XXL-SKU" } });
    fireEvent.change(nameInput, { target: { value: "Black / 3XL" } });
    expect(skuInput.value).toBe("CUSTOM-XXL-SKU");

    fireEvent.click(screen.getByRole("button", { name: "Create Variant" }));

    await waitFor(() => {
      expect(mockCreateProductVariant).toHaveBeenCalledWith(
        "prod-1",
        expect.objectContaining({
          name: "Black / 3XL",
          sku: "CUSTOM-XXL-SKU",
          ean: undefined,
          initialStock: undefined,
          priceGross: Number.parseFloat(sourceVariant.priceGross),
          attributes: sourceVariant.attributes,
        }),
      );
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});
