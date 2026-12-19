import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import {
  OrderStatus,
  PaymentStatus,
  ProductStatus,
  ProductVariantKind,
  type OrderDetailResponse,
  type OrderLineItemResponse,
  type ProductDetailResponse,
  type ProductSummary,
} from "@openbase/contracts";
import enMessages from "../messages/en.json";
import { AuthProvider } from "../src/components/layout/auth-context";
import { ToastProvider } from "../src/components/openbase/toast-provider";
import { BundleComponentsEditor } from "../src/features/bundles/bundle-components-editor";
import { SetEditor } from "../src/features/bundles/set-editor";
import { SetsTable } from "../src/features/bundles/sets-table";
import { OrderItemsTable } from "../src/features/orders/order-items-table";
import { PackingWorkspace } from "../src/features/packing/packing-workspace";

const mockPush = vi.fn();
const mockReplace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    refresh: vi.fn(),
  }),
  usePathname: () => "/sets",
  useSearchParams: () => new URLSearchParams(),
}));

const sampleSetProduct: ProductSummary = {
  id: "01950000-0000-7000-8000-000000000500",
  accountId: "01950000-0000-7000-8000-000000000001",
  name: "Breakfast Gift Set",
  description: null,
  category: null,
  imageUrl: null,
  status: ProductStatus.ACTIVE,
  metadata: {},
  variants: [
    {
      id: "01950000-0000-7000-8000-000000000501",
      accountId: "01950000-0000-7000-8000-000000000001",
      productId: "01950000-0000-7000-8000-000000000500",
      kind: ProductVariantKind.BUNDLE,
      sku: "SET-GIFT",
      ean: "5901234567899",
      name: "Breakfast Gift Set",
      imageUrl: null,
      priceGross: "89.99",
      purchasePriceGross: null,
      currency: "PLN",
      vatRate: "23.00",
      weightGrams: 400,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
      attributes: {},
      aggregateRevision: 1,
      totalOnHand: 0,
      totalReserved: 0,
      totalUnreserved: 0,
      totalSellable: 3,
      listingsCount: 1,
      bundleComponents: [
        {
          componentVariantId: "01950000-0000-7000-8000-000000000301",
          productId: "01950000-0000-7000-8000-000000000401",
          productName: "Mug",
          variantName: "White",
          sku: "MUG-WHT",
          ean: "5901234567890",
          imageUrl: null,
          quantity: 1,
          sellableStock: 10,
          availableSets: 10,
          weightGrams: 300,
          purchasePriceGross: null,
          currency: "PLN",
          isBottleneck: false,
        },
        {
          componentVariantId: "01950000-0000-7000-8000-000000000302",
          productId: "01950000-0000-7000-8000-000000000402",
          productName: "Spoon",
          variantName: "Gold",
          sku: "SPOON-GLD",
          ean: null,
          imageUrl: null,
          quantity: 2,
          sellableStock: 7,
          availableSets: 3,
          weightGrams: 50,
          purchasePriceGross: null,
          currency: "PLN",
          isBottleneck: true,
        },
      ],
      bundleBottleneck: {
        componentVariantId: "01950000-0000-7000-8000-000000000302",
        productId: "01950000-0000-7000-8000-000000000402",
        productName: "Spoon",
        variantName: "Gold",
        sku: "SPOON-GLD",
        requiredQuantity: 2,
        sellableStock: 7,
        availableSets: 3,
      },
      createdAt: "2026-12-19T12:00:00.000Z",
      updatedAt: "2026-12-19T12:00:00.000Z",
    },
  ],
  linkedIntegrations: [],
  createdAt: "2026-12-19T12:00:00.000Z",
  updatedAt: "2026-12-19T12:00:00.000Z",
};

const mockUpdateProduct = vi.fn().mockResolvedValue(sampleSetProduct);
const mockUpdateVariant = vi
  .fn()
  .mockResolvedValue(sampleSetProduct.variants[0]);
const mockUpdateComponents = vi
  .fn()
  .mockResolvedValue(sampleSetProduct.variants[0]);

vi.mock("@/lib/api", () => ({
  getProductDetail: vi.fn(async (): Promise<ProductDetailResponse> => ({
    product: sampleSetProduct,
    listings: [],
  })),
  listIntegrations: vi.fn(async () => ({
    data: [],
    pageInfo: { hasMore: false, nextCursor: null },
  })),
  listProducts: vi.fn(async () => ({
    data: [],
    pageInfo: { hasMore: false, nextCursor: null },
  })),
  updateProduct: (...args: unknown[]) => mockUpdateProduct(...args),
  updateProductVariant: (...args: unknown[]) => mockUpdateVariant(...args),
  updateBundleComponents: (...args: unknown[]) => mockUpdateComponents(...args),
  bulkUpdateProductStatus: vi.fn(),
  deleteProduct: vi.fn(),
  deleteProductListing: vi.fn(),
  triggerInventorySync: vi.fn(),
  updateProductListing: vi.fn(),
  listInventoryLevels: vi.fn(async () => ({
    data: [],
    pageInfo: { hasMore: false, nextCursor: null },
  })),
  adjustInventoryStock: vi.fn(),
  listMarketplaceOffers: vi.fn(async () => ({
    data: [],
    pageInfo: { hasMore: false, nextCursor: null },
  })),
  bulkPairMarketplaceOffers: vi.fn(),
}));

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <AuthProvider user={null}>
          <ToastProvider>{ui}</ToastProvider>
        </AuthProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const sampleBundleItem: OrderLineItemResponse = {
  id: "01950000-0000-7000-8000-000000000101",
  orderId: "01950000-0000-7000-8000-000000000100",
  productId: null,
  variantId: null,
  sku: "SET-GIFT",
  ean: null,
  name: "Breakfast Gift Set",
  imageUrl: null,
  quantity: 2,
  unitPriceGross: "89.99",
  vatRate: "23.00",
  bundleSnapshot: {
    bundleVariantId: "01950000-0000-7000-8000-000000000201",
    bundleSku: "SET-GIFT",
    bundleName: "Breakfast Gift Set",
    components: [
      {
        variantId: "01950000-0000-7000-8000-000000000301",
        productId: "01950000-0000-7000-8000-000000000401",
        sku: "MUG-WHT",
        ean: "5901234567890",
        name: "White",
        productName: "Mug",
        imageUrl: null,
        quantityPerSet: 1,
        totalQuantity: 2,
      },
      {
        variantId: "01950000-0000-7000-8000-000000000302",
        productId: "01950000-0000-7000-8000-000000000402",
        sku: "SPOON-GLD",
        ean: null,
        name: "Gold",
        productName: "Spoon",
        imageUrl: null,
        quantityPerSet: 2,
        totalQuantity: 4,
      },
    ],
  },
  metadata: {},
  createdAt: "2026-12-19T12:00:00.000Z",
};

describe("product sets UI", () => {
  it("shows live calculated set stock and bottleneck in BundleComponentsEditor", () => {
    renderWithProviders(
      <BundleComponentsEditor
        value={[
          {
            componentVariantId: "v-mug",
            productId: "p-mug",
            productName: "Mug",
            variantName: "White",
            sku: "MUG-WHT",
            imageUrl: null,
            quantity: 1,
            sellableStock: 10,
            weightGrams: 300,
            purchasePriceGross: null,
            currency: "PLN",
          },
          {
            componentVariantId: "v-spoon",
            productId: "p-spoon",
            productName: "Spoon",
            variantName: "Gold",
            sku: "SPOON-GLD",
            imageUrl: null,
            quantity: 2,
            sellableStock: 7,
            weightGrams: 50,
            purchasePriceGross: null,
            currency: "PLN",
          },
        ]}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText("Available sets: 3")).toBeTruthy();
    expect(screen.getByText("Limited by: Spoon (7 pcs)")).toBeTruthy();
    expect(screen.getByText("Weight: 400 g")).toBeTruthy();
  });

  it("renders expanded physical pick checklist in PackingWorkspace for set items", () => {
    const detail: OrderDetailResponse = {
      order: {
        id: "01950000-0000-7000-8000-000000000100",
        accountId: "01950000-0000-7000-8000-000000000001",
        integrationId: "01950000-0000-7000-8000-000000000002",
        externalOrderId: "EXT-1",
        status: OrderStatus.PAID,
        paymentStatus: PaymentStatus.PAID,
        customerName: "Jan Kowalski",
        customerEmail: "jan@example.com",
        customerPhone: null,
        deliveryAddress: {
          name: "Jan Kowalski",
          street: "Testowa",
          buildingNumber: "1",
          postalCode: "00-001",
          city: "Warszawa",
          countryCode: "PL",
        },
        invoiceAddress: null,
        pickupPointId: null,
        totalGross: "179.98",
        currency: "PLN",
        metadata: {},
        externalCreatedAt: "2026-12-19T12:00:00.000Z",
        createdAt: "2026-12-19T12:00:00.000Z",
        updatedAt: "2026-12-19T12:00:00.000Z",
      },
      items: [sampleBundleItem],
      statusHistory: [],
    };

    renderWithProviders(
      <PackingWorkspace
        detail={detail}
        isMarkingPacked={false}
        markPackedError={null}
        onMarkAsPacked={vi.fn()}
      />,
    );

    expect(screen.getByText("Set")).toBeTruthy();
    expect(
      screen.getByText("Pick these physical items for the set:"),
    ).toBeTruthy();
    expect(screen.getByText("Mug · White")).toBeTruthy();
    expect(screen.getByText("Spoon · Gold")).toBeTruthy();
    expect(screen.getByText("Qty: 4")).toBeTruthy();
  });

  it("renders inline set contents with component links in OrderItemsTable", () => {
    renderWithProviders(
      <OrderItemsTable currency="PLN" items={[sampleBundleItem]} />,
    );

    expect(screen.getByText("Set contents:")).toBeTruthy();
    const mugLink = screen.getByRole("link", { name: "Mug · White" });
    expect(mugLink.getAttribute("href")).toBe(
      "/products/01950000-0000-7000-8000-000000000401?variantId=01950000-0000-7000-8000-000000000301",
    );
    expect(screen.getByText("4x")).toBeTruthy();
  });

  it("renders inline set contents, computed availability, and direct edit link in SetsTable", () => {
    renderWithProviders(
      <SetsTable
        sets={[sampleSetProduct]}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onToggleArchive={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    expect(screen.getByText("Breakfast Gift Set")).toBeTruthy();
    expect(screen.getByText("SET-GIFT")).toBeTruthy();
    expect(screen.getByText("1x")).toBeTruthy();
    expect(screen.getByText("Mug")).toBeTruthy();
    expect(screen.getByText("2x")).toBeTruthy();
    expect(screen.getByText("Spoon")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText("Limited by: Spoon (7 pcs)")).toBeTruthy();

    const editLink = screen.getByRole("link", {
      name: "Edit set Breakfast Gift Set",
    });
    expect(editLink.getAttribute("href")).toBe(`/sets/${sampleSetProduct.id}`);
  });

  it("renders Set details and Set contents simultaneously in SetEditor and saves changes", async () => {
    mockUpdateProduct.mockClear();
    mockUpdateVariant.mockClear();
    mockUpdateComponents.mockClear();

    renderWithProviders(<SetEditor setId={sampleSetProduct.id} />);

    const nameInput = await screen.findByLabelText("Set name");
    expect(screen.getByText("Set contents")).toBeTruthy();
    expect(screen.getByText("Set details")).toBeTruthy();
    expect(screen.getByText("Available sets: 3")).toBeTruthy();

    fireEvent.change(nameInput, { target: { value: "Deluxe Gift Set" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Increase quantity of Spoon" }),
    );

    expect(screen.getByText("Available sets: 2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await vi.waitFor(() => {
      expect(mockUpdateProduct).toHaveBeenCalledTimes(1);
      expect(mockUpdateVariant).toHaveBeenCalledTimes(1);
      expect(mockUpdateComponents).toHaveBeenCalledTimes(1);
    });

    expect(mockUpdateProduct).toHaveBeenCalledWith(sampleSetProduct.id, {
      name: "Deluxe Gift Set",
    });
    expect(mockUpdateComponents).toHaveBeenCalledWith(
      sampleSetProduct.variants[0]?.id,
      {
        components: [
          {
            componentVariantId: "01950000-0000-7000-8000-000000000301",
            quantity: 1,
          },
          {
            componentVariantId: "01950000-0000-7000-8000-000000000302",
            quantity: 3,
          },
        ],
      },
    );
  });
});
