import {
  ProductExpiryFilter,
  ProductStatus,
  ProductStockStatus,
  type ProductSummary,
  type ProductVariant,
  type StorageVariantRow,
} from "@openbase/contracts";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: vi.fn() }),
}));
import {
  buildProductsUrl,
  countActiveProductFilters,
  parseProductsSearchParams,
} from "@/features/products/filters";
import {
  summarizeProductPrices,
  summarizeProductStock,
} from "@/features/products/price-summary";
import { ProductExpandedRow } from "@/features/products/product-expanded-row";
import { DeleteProductConfirmDialog } from "@/features/products/product-delete-dialogs";
import { ProductsTable } from "@/features/products/products-table";
import { ProductsToolbar } from "@/features/products/products-toolbar";
import { StorageVariantsTable } from "@/features/products/storage-variants-table";
import { createTestWrapper } from "./test-utils";

function makeVariant(overrides: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id: "var-1",
    accountId: "acc-1",
    productId: "prod-1",
    sku: "NIKE-BLK-M",
    ean: "5901234567890",
    name: "Black / M",
    priceGross: "129.00",
    purchasePriceGross: null,
    currency: "PLN",
    vatRate: "23.00",
    weightGrams: 220,
    lengthMm: null,
    widthMm: null,
    heightMm: null,
    attributes: {},
    aggregateRevision: 3,
    totalOnHand: 25,
    totalReserved: 5,
    totalUnreserved: 20,
    totalSellable: 18,
    plannedIncomingQuantity: 0,
    sold30d: 0,
    nearExpiryQuantity: 0,
    listingsCount: 2,
    usedInBundlesCount: 0,
    createdAt: "2026-11-28T12:00:00.000Z",
    updatedAt: "2026-11-28T12:00:00.000Z",
    ...overrides,
  };
}

function makeProduct(overrides: Partial<ProductSummary> = {}): ProductSummary {
  return {
    id: "prod-1",
    accountId: "acc-1",
    name: "Nike Dri-FIT T-Shirt",
    description: null,
    category: "Apparel",
    status: ProductStatus.ACTIVE,
    metadata: {},
    variants: [
      makeVariant(),
      makeVariant({
        id: "var-2",
        sku: "NIKE-BLK-L",
        ean: "5901234567891",
        name: "Black / L",
        priceGross: "149.00",
        totalOnHand: 12,
        totalReserved: 2,
        totalUnreserved: 10,
        totalSellable: 10,
        listingsCount: 1,
      }),
    ],
    linkedIntegrations: [
      {
        integrationId: "int-1",
        name: "Allegro Main",
        provider: "ALLEGRO",
      },
    ],
    createdAt: "2026-11-28T12:00:00.000Z",
    updatedAt: "2026-11-28T12:00:00.000Z",
    ...overrides,
  };
}

describe("Product price and stock aggregation helpers", () => {
  it("sums per-variant sellable instead of onHand - reserved", () => {
    const product = makeProduct();
    const stock = summarizeProductStock(product.variants);
    expect(stock).toEqual({
      onHand: 37,
      reserved: 7,
      sellable: 28,
    });
  });

  it("shows price range for same currency and never mixes different currencies", () => {
    const sameCurrency = summarizeProductPrices(
      [
        makeVariant({ priceGross: "129.00", currency: "PLN" }),
        makeVariant({ id: "v2", priceGross: "149.00", currency: "PLN" }),
      ],
      "en",
    );
    expect(sameCurrency).toHaveLength(1);
    expect(sameCurrency[0]?.formatted).toContain("–");

    const mixedCurrency = summarizeProductPrices(
      [
        makeVariant({ priceGross: "129.00", currency: "PLN" }),
        makeVariant({ id: "v2", priceGross: "29.99", currency: "EUR" }),
      ],
      "en",
    );
    expect(mixedCurrency).toHaveLength(2);
    expect(mixedCurrency.map((item) => item.currency)).toEqual(["PLN", "EUR"]);
  });
});

describe("Products URL filters", () => {
  it("parses and builds Saved-Views-compatible URL query params", () => {
    const params = new URLSearchParams(
      "status=ACTIVE&stockStatus=LOW_STOCK&nearExpiry=true&integrationId=int-1&search=nike&productId=prod-1",
    );
    const parsed = parseProductsSearchParams(params);
    expect(parsed.productId).toBe("prod-1");
    expect(parsed.filters).toEqual({
      status: ProductStatus.ACTIVE,
      stockStatus: ProductStockStatus.LOW_STOCK,
      nearExpiryOnly: true,
      expiryStatus: "NEAR_EXPIRY",
      integrationId: "int-1",
      search: "nike",
    });
    expect(countActiveProductFilters(parsed.filters)).toBe(5);

    const cleared = buildProductsUrl("/products", params, {
      stockStatus: null,
      nearExpiryOnly: null,
      search: null,
    });
    expect(cleared).toBe(
      "/products?status=ACTIVE&integrationId=int-1&productId=prod-1",
    );
  });
});

describe("ProductsToolbar", () => {
  it("keeps lifecycle, expiry, and stock filters inside the Filters popover and toggles view mode", () => {
    const onFilterChange = vi.fn();
    const onViewModeChange = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <ProductsToolbar
        filters={{}}
        marketplaceIntegrations={[]}
        nearExpiryProductsCount={2}
        viewMode="variants"
        onViewModeChange={onViewModeChange}
        onFilterChange={onFilterChange}
        onClearFilters={vi.fn()}
      />,
      { wrapper },
    );

    // No top-level underline tabs or standalone alert chip
    expect(screen.queryByRole("button", { name: "Active" })).toBeNull();
    expect(screen.queryByRole("button", { name: /near expiry/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Low stock" })).toBeNull();

    // View mode toggle is visible in toolbar
    fireEvent.click(screen.getByRole("button", { name: "Products" }));
    expect(onViewModeChange).toHaveBeenCalledWith("products");

    // Open Filters popover
    fireEvent.click(screen.getByRole("button", { name: /filters/i }));

    fireEvent.click(screen.getByRole("button", { name: "Active" }));
    expect(onFilterChange).toHaveBeenCalledWith(
      { status: ProductStatus.ACTIVE },
      "push",
    );

    fireEvent.click(screen.getByRole("button", { name: /near expiry/i }));
    expect(onFilterChange).toHaveBeenCalledWith(
      { expiryStatus: "NEAR_EXPIRY", nearExpiryOnly: null },
      "push",
    );

    fireEvent.click(screen.getByRole("button", { name: "Low stock" }));
    expect(onFilterChange).toHaveBeenCalledWith(
      { stockStatus: ProductStockStatus.LOW_STOCK },
      "push",
    );

    fireEvent.click(screen.getByRole("button", { name: "Below min stock" }));
    expect(onFilterChange).toHaveBeenCalledWith(
      { stockStatus: ProductStockStatus.BELOW_MIN_ALERT },
      "push",
    );
  });
});

describe("ProductsTable (Product Core rows + whole-row expand)", () => {
  it("renders plain-text product title, triggers expand on whole-row click, and keeps Edit link + checkboxes isolated", () => {
    const onToggleExpand = vi.fn();
    const onRowSelectionChange = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });
    const product = makeProduct();

    render(
      <ProductsTable
        products={[product]}
        expandedProductId={null}
        rowSelection={{}}
        onRowSelectionChange={onRowSelectionChange}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onToggleExpand={onToggleExpand}
      />,
      { wrapper },
    );

    const table = within(screen.getByRole("table"));
    expect(table.getByText("Allegro Main")).toBeDefined();
    expect(table.getByText("2 variants")).toBeDefined();
    expect(table.queryByText(/SKU: NIKE-BLK-M/)).toBeNull();
    expect(table.queryByRole("columnheader", { name: /price/i })).toBeNull();

    // Product title is plain text (not a competing anchor over the clickable row)
    expect(
      table.queryByRole("link", { name: "Nike Dri-FIT T-Shirt" }),
    ).toBeNull();

    // Clicking the product row toggles inline expansion
    const productRow = table.getByText("Nike Dri-FIT T-Shirt").closest("tr");
    expect(productRow).toBeTruthy();
    if (productRow) {
      fireEvent.click(productRow);
    }
    expect(onToggleExpand).toHaveBeenCalledTimes(1);
    expect(onToggleExpand).toHaveBeenCalledWith("prod-1");

    // Expand chevron button also calls onToggleExpand cleanly (once)
    const expandBtn = table.getByRole("button", {
      name: "Expand variants for Nike Dri-FIT T-Shirt",
    });
    fireEvent.click(expandBtn);
    expect(onToggleExpand).toHaveBeenCalledTimes(2);

    // Checkbox click never triggers row expansion
    fireEvent.click(
      table.getByRole("checkbox", { name: "Select row Nike Dri-FIT T-Shirt" }),
    );
    expect(onToggleExpand).toHaveBeenCalledTimes(2);

    // Explicit right-edge Edit link navigates to /products/prod-1 without triggering expand
    const editLink = table.getByRole("link", {
      name: "Open product details for Nike Dri-FIT T-Shirt",
    });
    expect(editLink.getAttribute("href")).toBe("/products/prod-1");
    fireEvent.click(editLink);
    expect(onToggleExpand).toHaveBeenCalledTimes(2);

    expect(screen.queryByRole("button", { name: "Adjust stock" })).toBeNull();
  });
});

describe("ProductExpandedRow (2-level variant summary)", () => {
  it("navigates to variant editor on row click without nesting a 3rd table or triggering Adjust Stock", () => {
    const onDeleteVariant = vi.fn();
    const onAdjustStock = vi.fn();
    const onConnectOffer = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });
    const product = makeProduct();

    render(
      <ProductExpandedRow
        product={product}
        onDeleteVariant={onDeleteVariant}
        onAdjustStock={onAdjustStock}
        onConnectOffer={onConnectOffer}
      />,
      { wrapper },
    );

    expect(screen.getByText("Black / M")).toBeDefined();
    expect(screen.getByText(/SKU: NIKE-BLK-M/)).toBeDefined();
    expect(screen.getByText("Black / L")).toBeDefined();

    // Clicking stock count navigates to variant editor rather than opening Adjust Stock
    mockPush.mockClear();
    fireEvent.click(screen.getByText("25"));
    expect(onAdjustStock).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith("/products/prod-1?variantId=var-1");
    expect(screen.queryByRole("tab", { name: "Stock & History" })).toBeNull();

    // Expanded product header does not render Add variant or Product details controls
    expect(screen.queryByRole("button", { name: /add variant/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /product details/i })).toBeNull();

    // Inline primary actions (Adjust stock, Edit link) + overflow menu (Connect offer, Delete)
    const editVariantLink = screen.getByRole("link", {
      name: "Edit variant NIKE-BLK-M",
    });
    expect(editVariantLink.getAttribute("href")).toBe(
      "/products/prod-1?variantId=var-1",
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Adjust stock for variant NIKE-BLK-M",
      }),
    );
    expect(onAdjustStock).toHaveBeenCalledWith(product, product.variants[0]);

    fireEvent.click(
      screen.getByRole("button", { name: "Operations for NIKE-BLK-M" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Connect offer" }));
    expect(onConnectOffer).toHaveBeenCalledWith(product, product.variants[0]);
  });

  it("shows deduplicated set badges on ProductsTable and deep-links variant set badge to the Sets tab", () => {
    const sharedSet = {
      productId: "01950000-0000-7000-8000-000000000901",
      variantId: "01950000-0000-7000-8000-000000000902",
      productName: "Gift Box Set",
      sku: "SET-GIFT-01",
      imageUrl: null,
      status: ProductStatus.ACTIVE,
      quantity: 2,
    };
    const secondSet = {
      productId: "01950000-0000-7000-8000-000000000903",
      variantId: "01950000-0000-7000-8000-000000000904",
      productName: "3-Pack Bundle",
      sku: "SET-3PACK",
      imageUrl: null,
      status: ProductStatus.ACTIVE,
      quantity: 3,
    };
    const product = makeProduct({
      variants: [
        makeVariant({
          totalSellable: 10,
          usedInBundlesCount: 2,
          usedInBundles: [sharedSet, secondSet],
        }),
        makeVariant({
          id: "var-2",
          sku: "NIKE-BLK-L",
          name: "Black / L",
          totalSellable: 4,
          usedInBundlesCount: 1,
          usedInBundles: [sharedSet],
        }),
      ],
    });
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <>
        <ProductsTable
          products={[product]}
          expandedProductId={null}
          rowSelection={{}}
          onRowSelectionChange={vi.fn()}
          hasNextPage={false}
          isFetchingNextPage={false}
          onLoadMore={vi.fn()}
          onToggleExpand={vi.fn()}
        />
        <ProductExpandedRow
          product={product}
          onDeleteVariant={vi.fn()}
          onAdjustStock={vi.fn()}
          onConnectOffer={vi.fn()}
        />
      </>,
      { wrapper },
    );

    // Deduplicated across variants in ProductsTable (2 distinct sets, not 3)
    const firstTable = screen.getAllByRole("table")[0];
    expect(firstTable).toBeTruthy();
    if (firstTable) {
      const productRow = within(firstTable)
        .getByText("Nike Dri-FIT T-Shirt")
        .closest("tr");
      expect(productRow).toBeTruthy();
      if (productRow) {
        expect(within(productRow).getByText("In 2 sets")).toBeDefined();
      }
    }

    // Variant set badge links straight to the Sets tab in ProductEditor
    const setBadgeLink = screen.getByRole("link", { name: "In 2 sets" });
    expect(setBadgeLink.getAttribute("href")).toBe(
      "/products/prod-1?variantId=var-1&tab=sets",
    );
  });
});

describe("StorageVariantsTable (Flat variants view with planned stock, min alert, and sales velocity)", () => {
  it("renders planned incoming badge, min stock alert badge, and 30d sales with days left", () => {
    const row: StorageVariantRow = {
      ...makeVariant({
        totalOnHand: 8,
        totalReserved: 2,
        totalSellable: 6,
        purchasePriceGross: "29.99",
        minStockAlert: 10,
        isBelowMinStock: true,
        plannedIncomingQuantity: 25,
        plannedDeliveriesCount: 1,
        nextPlannedAt: "2026-12-28T10:00:00.000Z",
        sold7d: 5,
        sold30d: 18,
        daysOfStockLeft: 10,
        lastSoldAt: "2026-12-24T08:00:00.000Z",
      }),
      productName: "Nike Dri-FIT T-Shirt",
      productCategory: "Apparel",
      productImageUrl: null,
      productStatus: ProductStatus.ACTIVE,
      productVariantCount: 2,
      linkedIntegrations: [],
    };
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <StorageVariantsTable
        variants={[row]}
        totalCount={1}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        expandedVariantId={null}
        onToggleExpand={vi.fn()}
        onAdjustStock={vi.fn()}
        onConnectOffer={vi.fn()}
      />,
      { wrapper },
    );

    const table = within(screen.getByRole("table"));
    expect(table.getByText("Nike Dri-FIT T-Shirt · Black / M")).toBeDefined();
    expect(table.getByText("Low stock (below 10)")).toBeDefined();
    expect(table.getByText("+25 planned")).toBeDefined();
    expect(table.getByText("18 sold")).toBeDefined();
    expect(table.queryByText("~10 d. left")).toBeNull();
    expect(table.queryByText(/PLN/)).toBeNull();
    expect(table.getByText("6 avail.")).toBeDefined();
  });

  it("preserves explicit expiryStatus when clearing nearExpiryOnly in buildProductsUrl", () => {
    const url = buildProductsUrl(
      "/products",
      new URLSearchParams("nearExpiry=true"),
      { nearExpiryOnly: false, expiryStatus: ProductExpiryFilter.EXPIRED },
    );
    expect(url).toBe("/products?expiryStatus=EXPIRED");

    const cleared = buildProductsUrl(
      "/products",
      new URLSearchParams("nearExpiry=true&expiryStatus=EXPIRED"),
      { nearExpiryOnly: false },
    );
    expect(cleared).toBe("/products");
  });

  it("renders linked channel badges in StorageVariantsTable Offers column", () => {
    const row: StorageVariantRow = {
      ...makeVariant({ listingsCount: 2 }),
      productName: "Nike Dri-FIT T-Shirt",
      productCategory: "Apparel",
      productImageUrl: null,
      productStatus: ProductStatus.ACTIVE,
      productVariantCount: 1,
      linkedIntegrations: [
        {
          integrationId: "int-1",
          name: "Allegro Main",
          provider: "ALLEGRO",
        },
      ],
    };
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <StorageVariantsTable
        variants={[row]}
        totalCount={1}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        expandedVariantId={null}
        onToggleExpand={vi.fn()}
        onAdjustStock={vi.fn()}
        onConnectOffer={vi.fn()}
      />,
      { wrapper },
    );

    const table = within(screen.getByRole("table"));
    expect(table.getByText("Allegro Main")).toBeDefined();
    expect(table.getByText("2 offers")).toBeDefined();
  });

  it("requires checkbox confirmation in DeleteProductConfirmDialog when product has linked offers", () => {
    const onConfirm = vi.fn();
    const product = makeProduct();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <DeleteProductConfirmDialog
        product={product}
        isPending={false}
        error={null}
        onOpenChange={vi.fn()}
        onConfirm={onConfirm}
      />,
      { wrapper },
    );

    const confirmBtn = screen.getByRole("button", { name: "Delete" });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);

    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledWith({ unlinkListings: true });
  });

  it("renders empty-variants state with Add Variant action in ProductExpandedRow when 0 variants remain", () => {
    const onAddVariant = vi.fn();
    const emptyProduct = makeProduct({ variants: [] });
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <ProductExpandedRow
        product={emptyProduct}
        onAddVariant={onAddVariant}
        onDeleteVariant={vi.fn()}
        onAdjustStock={vi.fn()}
        onConnectOffer={vi.fn()}
      />,
      { wrapper },
    );

    expect(
      screen.getByText(
        "This product has no variants yet. Add a variant to manage stock, prices, and marketplace offers.",
      ),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Add Variant" }));
    expect(onAddVariant).toHaveBeenCalledWith(emptyProduct);
  });
});
