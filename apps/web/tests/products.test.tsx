import {
  ProductStatus,
  ProductStockStatus,
  type ProductSummary,
} from "@openbase/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  buildProductsUrl,
  countActiveProductFilters,
  parseProductsSearchParams,
} from "@/features/products/filters";
import { ProductsTable } from "@/features/products/products-table";
import { ProductsToolbar } from "@/features/products/products-toolbar";
import { createTestWrapper } from "./test-utils";

function makeProduct(overrides: Partial<ProductSummary> = {}): ProductSummary {
  return {
    id: "prod-1",
    accountId: "acc-1",
    name: "Apple iPhone 17 Pro 256GB",
    description: null,
    category: "Smartphones",
    status: ProductStatus.ACTIVE,
    metadata: {},
    variants: [
      {
        id: "var-1",
        accountId: "acc-1",
        productId: "prod-1",
        sku: "SKU-IP17-256",
        ean: "5901234567890",
        name: "256GB Silver",
        priceGross: "4999.00",
        currency: "PLN",
        vatRate: "23.00",
        weightGrams: 220,
        lengthMm: null,
        widthMm: null,
        heightMm: null,
        attributes: {},
        aggregateRevision: 3,
        totalOnHand: 12,
        totalReserved: 2,
        totalUnreserved: 10,
        totalSellable: 10,
        listingsCount: 1,
        createdAt: "2026-11-28T12:00:00.000Z",
        updatedAt: "2026-11-28T12:00:00.000Z",
      },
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

describe("Products URL filters", () => {
  it("parses and builds Saved-Views-compatible URL query params", () => {
    const params = new URLSearchParams(
      "status=ACTIVE&stockStatus=LOW_STOCK&warehouseId=wh-1&integrationId=int-1&search=iphone&productId=prod-1",
    );
    const parsed = parseProductsSearchParams(params);
    expect(parsed.productId).toBe("prod-1");
    expect(parsed.filters).toEqual({
      status: ProductStatus.ACTIVE,
      stockStatus: ProductStockStatus.LOW_STOCK,
      warehouseId: "wh-1",
      integrationId: "int-1",
      search: "iphone",
    });
    expect(countActiveProductFilters(parsed.filters)).toBe(5);

    const cleared = buildProductsUrl("/products", params, {
      stockStatus: null,
      search: null,
    });
    expect(cleared).toBe(
      "/products?status=ACTIVE&warehouseId=wh-1&integrationId=int-1&productId=prod-1",
    );
  });
});

describe("ProductsToolbar", () => {
  it("renders quick stock/status pills and invokes filter and create handlers", () => {
    const onFilterChange = vi.fn();
    const onOpenCreate = vi.fn();
    const onOpenImport = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    render(
      <ProductsToolbar
        filters={{}}
        warehouses={[]}
        marketplaceIntegrations={[]}
        onFilterChange={onFilterChange}
        onClearFilters={vi.fn()}
        onOpenImport={onOpenImport}
        onOpenCreate={onOpenCreate}
      />,
      { wrapper },
    );

    fireEvent.click(screen.getByRole("button", { name: "Low stock" }));
    expect(onFilterChange).toHaveBeenCalledWith(
      { stockStatus: ProductStockStatus.LOW_STOCK },
      "push",
    );

    fireEvent.click(screen.getByRole("button", { name: /new product/i }));
    expect(onOpenCreate).toHaveBeenCalledTimes(1);
  });
});

describe("ProductsTable", () => {
  it("renders stacked product metadata, channel badges, and right-edge Operations menu with cross-links", () => {
    const onOpenProduct = vi.fn();
    const onAdjustStock = vi.fn();
    const onDuplicateProduct = vi.fn();
    const onToggleArchive = vi.fn();
    const onRequestDelete = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });

    const product = makeProduct();

    render(
      <ProductsTable
        products={[product]}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onOpenProduct={onOpenProduct}
        onAdjustStock={onAdjustStock}
        onDuplicateProduct={onDuplicateProduct}
        onToggleArchive={onToggleArchive}
        onRequestDelete={onRequestDelete}
      />,
      { wrapper },
    );

    expect(screen.getByText("Allegro Main")).toBeDefined();
    expect(screen.getByText(/SKU: SKU-IP17-256/)).toBeDefined();

    // Clicking product title opens detail sheet
    fireEvent.click(
      screen.getByRole("button", { name: "Apple iPhone 17 Pro 256GB" }),
    );
    expect(onOpenProduct).toHaveBeenCalledWith("prod-1");

    // Operations menu exposes Adjust stock, Inventory link, Marketplace Offers link, Duplicate, Archive, Delete
    fireEvent.click(
      screen.getByRole("button", {
        name: "Operations for Apple iPhone 17 Pro 256GB",
      }),
    );

    expect(
      screen
        .getByRole("menuitem", { name: "View in Inventory" })
        .getAttribute("href"),
    ).toBe("/inventory?sku=SKU-IP17-256");

    expect(
      screen
        .getByRole("menuitem", { name: "View Marketplace Offers" })
        .getAttribute("href"),
    ).toBe("/marketplace-offers?search=SKU-IP17-256");

    fireEvent.click(screen.getByText("Adjust stock"));
    expect(onAdjustStock).toHaveBeenCalledWith(product);
  });
});

