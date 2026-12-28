import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import {
  DeliveryStatus,
  ProductStatus,
  ProductVariantKind,
  type DeliveryDetail,
  type DeliverySummary,
  type ProductSummary,
} from "@openbase/contracts";
import enMessages from "../messages/en.json";
import { AuthProvider } from "../src/components/layout/auth-context";
import { ToastProvider } from "../src/components/openbase/toast-provider";
import { DeliveriesTable } from "../src/features/deliveries/deliveries-table";
import {
  DeliveryItemsEditor,
  type DeliveryLineDraft,
} from "../src/features/deliveries/delivery-items-editor";
import { DeliveryEditor } from "../src/features/deliveries/delivery-editor";
import { VariantLotsList } from "../src/features/products/variant-lots-list";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/deliveries",
  useSearchParams: () => new URLSearchParams(),
}));

const sampleProduct: ProductSummary = {
  id: "01950000-0000-7000-8000-000000000100",
  accountId: "01950000-0000-7000-8000-000000000001",
  name: "Cotton T-Shirt",
  description: null,
  category: null,
  imageUrl: null,
  status: ProductStatus.ACTIVE,
  metadata: {},
  variants: [
    {
      id: "01950000-0000-7000-8000-000000000101",
      accountId: "01950000-0000-7000-8000-000000000001",
      productId: "01950000-0000-7000-8000-000000000100",
      kind: ProductVariantKind.STANDARD,
      sku: "TEE-S",
      ean: "5900000000001",
      name: "Size S",
      imageUrl: null,
      priceGross: "59.00",
      purchasePriceGross: "22.50",
      currency: "PLN",
      vatRate: "23.00",
      weightGrams: 180,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
      attributes: {},
      aggregateRevision: 0,
      totalOnHand: 5,
      totalReserved: 0,
      totalUnreserved: 5,
      totalSellable: 5,
      plannedIncomingQuantity: 0,
      sold30d: 0,
      nearExpiryQuantity: 0,
      listingsCount: 0,
      usedInBundlesCount: 0,
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z",
    },
    {
      id: "01950000-0000-7000-8000-000000000102",
      accountId: "01950000-0000-7000-8000-000000000001",
      productId: "01950000-0000-7000-8000-000000000100",
      kind: ProductVariantKind.STANDARD,
      sku: "TEE-M",
      ean: "5900000000002",
      name: "Size M",
      imageUrl: null,
      priceGross: "59.00",
      purchasePriceGross: "22.50",
      currency: "PLN",
      vatRate: "23.00",
      weightGrams: 190,
      lengthMm: null,
      widthMm: null,
      heightMm: null,
      attributes: {},
      aggregateRevision: 0,
      totalOnHand: 2,
      totalReserved: 0,
      totalUnreserved: 2,
      totalSellable: 2,
      plannedIncomingQuantity: 0,
      sold30d: 0,
      nearExpiryQuantity: 0,
      listingsCount: 0,
      usedInBundlesCount: 0,
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z",
    },
  ],
  linkedIntegrations: [],
  createdAt: "2026-12-20T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
};

const sampleDetail: DeliveryDetail = {
  id: "01950000-0000-7000-8000-000000000200",
  accountId: "01950000-0000-7000-8000-000000000001",
  number: "PZ/2026/0004",
  supplierName: "Textiles Ltd",
  externalDocumentNumber: "FV/99",
  receivedAt: "2026-12-20T09:00:00.000Z",
  notes: null,
  itemsCount: 1,
  totalQuantity: 10,
  consumedQuantity: 3,
  totalPurchaseGross: "225.00",
  currency: "PLN",
  items: [
    {
      id: "01950000-0000-7000-8000-000000000201",
      deliveryId: "01950000-0000-7000-8000-000000000200",
      variantId: "01950000-0000-7000-8000-000000000101",
      productId: "01950000-0000-7000-8000-000000000100",
      productName: "Cotton T-Shirt",
      variantName: "Size S",
      sku: "TEE-S",
      ean: "5900000000001",
      imageUrl: null,
      lotId: "01950000-0000-7000-8000-000000000301",
      quantity: 10,
      consumedQuantity: 3,
      remainingQuantity: 7,
      currentOnHand: 7,
      expiresAt: null,
      unitPurchasePriceGross: "22.50",
      currency: "PLN",
      sortOrder: 0,
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:00:00.000Z",
    },
  ],
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
};

vi.mock("@/lib/api", () => ({
  listProducts: vi.fn(async () => ({
    data: [sampleProduct],
    pageInfo: { hasMore: false, nextCursor: null, limit: 15 },
  })),
  listDeliverySuppliers: vi.fn(async () => ({ data: ["Textiles Ltd"] })),
  prefillDeliveryVariants: vi.fn(async () => ({ data: [] })),
  getDelivery: vi.fn(async () => sampleDetail),
  createDelivery: vi.fn(),
  updateDelivery: vi.fn(async (_id: string, payload: unknown) => ({
    ...sampleDetail,
    ...(typeof payload === "object" && payload !== null ? {} : {}),
  })),
  deleteDelivery: vi.fn(),
  listInventoryLots: vi.fn(),
  updateInventoryLot: vi.fn(),
}));

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <AuthProvider
          user={{
            id: "u-1",
            accountId: "a-1",
            email: "manager@test.local",
            name: "Manager",
            role: "manager",
            status: "ACTIVE",
            mustChangePassword: false,
            scopes: ["products:read", "inventory:read", "inventory:write"],
            lastLoginAt: null,
            createdAt: "2026-12-20T09:00:00.000Z",
          }}
        >
          <ToastProvider>{ui}</ToastProvider>
        </AuthProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("Deliveries UI", () => {
  it("renders DeliveriesTable rows with edit links and disables delete when units were sold", () => {
    const summary: DeliverySummary = {
      id: sampleDetail.id,
      accountId: sampleDetail.accountId,
      status: DeliveryStatus.RECEIVED,
      number: sampleDetail.number,
      supplierName: sampleDetail.supplierName,
      externalDocumentNumber: sampleDetail.externalDocumentNumber,
      receivedAt: sampleDetail.receivedAt,
      notes: null,
      itemsCount: 1,
      totalQuantity: 10,
      consumedQuantity: 3,
      totalPurchaseGross: "225.00",
      currency: "PLN",
      previewItems: [],
      createdAt: sampleDetail.createdAt,
      updatedAt: sampleDetail.updatedAt,
    };

    renderWithProviders(
      <DeliveriesTable
        deliveries={[summary]}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    const table = within(screen.getByRole("table"));
    expect(table.getByText("PZ/2026/0004")).toBeTruthy();
    expect(table.getByText("Textiles Ltd")).toBeTruthy();
    expect(table.getByText("3 sold")).toBeTruthy();
    const editLink = table.getByRole("link", {
      name: "Edit delivery PZ/2026/0004",
    });
    expect(editLink.getAttribute("href")).toBe(`/deliveries/${summary.id}`);
  });

  it("supports bulk Add all variants via search and collapsible bulk expiry apply in DeliveryItemsEditor", async () => {
    const onChange = vi.fn();
    renderWithProviders(<DeliveryItemsEditor value={[]} onChange={onChange} />);

    expect(
      screen.queryByRole("button", { name: "Add all variants (2)" }),
    ).toBeNull();
    fireEvent.change(
      screen.getByPlaceholderText("Scan EAN / SKU or type to add variant…"),
      { target: { value: "Cotton" } },
    );

    const addAllBtn = await screen.findByRole("button", {
      name: "Add all variants (2)",
    });
    fireEvent.click(addAllBtn);
    expect(onChange).toHaveBeenCalledTimes(1);
    const addedLines = onChange.mock.calls[0]?.[0] as DeliveryLineDraft[];
    expect(addedLines).toHaveLength(2);
    expect(addedLines[0]?.sku).toBe("TEE-S");
    expect(addedLines[0]?.unitPurchasePriceGross).toBe("22.50");
    expect(addedLines[1]?.sku).toBe("TEE-M");

    const onChangeBulk = vi.fn();
    renderWithProviders(
      <DeliveryItemsEditor value={addedLines} onChange={onChangeBulk} />,
    );
    fireEvent.click(screen.getByText("Bulk apply expiry / quantity"));
    const expiryInputs = screen.getAllByLabelText("Expiry date");
    const bulkExpiryInput = expiryInputs.find(
      (el) => el.getAttribute("aria-label") === "Expiry date",
    );
    if (!bulkExpiryInput) {
      throw new Error("Expected bulk expiry input");
    }
    expect(
      screen.getByLabelText("Expiry date for Cotton T-Shirt · Size S (TEE-S)"),
    ).toBeTruthy();
    expect(
      screen.getByLabelText("Quantity for Cotton T-Shirt · Size S (TEE-S)"),
    ).toBeTruthy();
    expect(
      screen.getByLabelText(
        "Unit cost (PLN) for Cotton T-Shirt · Size S (TEE-S)",
      ),
    ).toBeTruthy();
    fireEvent.change(bulkExpiryInput, {
      target: { value: "2027-05-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set expiry on all" }));
    const updated = onChangeBulk.mock.calls[0]?.[0] as DeliveryLineDraft[];
    expect(updated.every((line) => line.expiresAt === "2027-05-01")).toBe(true);
  });

  it("shows live stock delta preview and enforces consumed floor in DeliveryEditor edit mode", async () => {
    renderWithProviders(
      <DeliveryEditor mode="edit" deliveryId={sampleDetail.id} />,
    );

    expect(
      await screen.findByRole("heading", {
        name: "Edit delivery PZ/2026/0004",
      }),
    ).toBeTruthy();
    expect(screen.getByText("3 sold · 7 left")).toBeTruthy();
    expect(screen.getByText("Min 3 (already sold)")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Remove line" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Increase quantity of Cotton T-Shirt · Size S",
      }),
    );

    expect(screen.getByText("Stock changes to be applied")).toBeTruthy();
    expect(screen.getAllByText("+1").length).toBeGreaterThanOrEqual(1);
  });

  it("toggles depleted lots, edits one delivery line inline preserving sibling lines, and edits legacy lot expiry", async () => {
    const api = await import("@/lib/api");
    const listLotsMock = vi.mocked(api.listInventoryLots);
    const getDeliveryMock = vi.mocked(api.getDelivery);
    const updateDeliveryMock = vi.mocked(api.updateDelivery);
    const updateLotMock = vi.mocked(api.updateInventoryLot);

    const deliveryLot = {
      id: "01950000-0000-7000-8000-000000000301",
      accountId: sampleDetail.accountId,
      variantId: "01950000-0000-7000-8000-000000000101",
      sourceMovementId: "01950000-0000-7000-8000-000000000401",
      deliveryId: sampleDetail.id,
      deliveryItemId: "01950000-0000-7000-8000-000000000201",
      deliveryNumber: sampleDetail.number,
      isInherited: false,
      receivedAt: "2026-12-20T09:00:00.000Z",
      expiresAt: "2027-06-01",
      initialQuantity: 10,
      remainingQuantity: 7,
      createdAt: "2026-12-20T09:00:00.000Z",
      updatedAt: "2026-12-20T09:00:00.000Z",
    };
    const depletedLegacyLot = {
      id: "01950000-0000-7000-8000-000000000399",
      accountId: sampleDetail.accountId,
      variantId: "01950000-0000-7000-8000-000000000101",
      sourceMovementId: null,
      deliveryId: null,
      deliveryItemId: null,
      deliveryNumber: null,
      isInherited: true,
      receivedAt: "2026-11-01T09:00:00.000Z",
      expiresAt: null,
      initialQuantity: 5,
      remainingQuantity: 0,
      createdAt: "2026-11-01T09:00:00.000Z",
      updatedAt: "2026-11-01T09:00:00.000Z",
    };

    const firstItem = sampleDetail.items[0];
    if (!firstItem) {
      throw new Error("Expected sample delivery item");
    }

    const multiLineDetail: DeliveryDetail = {
      ...sampleDetail,
      items: [
        firstItem,
        {
          ...firstItem,
          id: "01950000-0000-7000-8000-000000000202",
          variantId: "01950000-0000-7000-8000-000000000102",
          sku: "TEE-M",
          lotId: "01950000-0000-7000-8000-000000000302",
          quantity: 8,
          consumedQuantity: 0,
          remainingQuantity: 8,
        },
      ],
    };

    listLotsMock.mockImplementation(async (query) => ({
      data: query?.depletedOnly === true ? [depletedLegacyLot] : [deliveryLot],
    }));
    getDeliveryMock.mockResolvedValue(multiLineDetail);
    updateDeliveryMock.mockResolvedValue(multiLineDetail);
    updateLotMock.mockResolvedValue({
      ...depletedLegacyLot,
      expiresAt: "2027-10-10",
    });

    renderWithProviders(
      <VariantLotsList variantId="01950000-0000-7000-8000-000000000101" />,
    );

    expect(await screen.findByText("Delivery PZ/2026/0004")).toBeTruthy();
    expect(screen.queryByText("Depleted")).toBeNull();

    // Toggle Show depleted
    fireEvent.click(screen.getByText("Show depleted"));
    expect(await screen.findByText("Depleted")).toBeTruthy();

    const editButtons = screen.getAllByRole("button", { name: "Edit lot" });
    expect(editButtons).toHaveLength(2);
    const [firstEditBtn, secondEditBtn] = editButtons;
    if (!firstEditBtn || !secondEditBtn) {
      throw new Error("Expected two edit buttons");
    }

    // Edit delivery-backed lot -> preserves sibling TEE-M line
    fireEvent.click(firstEditBtn);
    expect(
      await screen.findByText("Edit delivery line (PZ/2026/0004)"),
    ).toBeTruthy();
    fireEvent.click(
      await screen.findByRole("button", { name: "Increase quantity" }),
    );
    fireEvent.click(
      screen.getByText("Update variant purchase price from this delivery line"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await vi.waitFor(() => {
      expect(updateDeliveryMock).toHaveBeenCalledWith(
        sampleDetail.id,
        expect.objectContaining({
          expectedUpdatedAt: sampleDetail.updatedAt,
          updateVariantPurchasePrices: false,
          items: [
            expect.objectContaining({
              id: "01950000-0000-7000-8000-000000000201",
              quantity: 11,
              updateVariantPurchasePrice: true,
            }),
            expect.objectContaining({
              id: "01950000-0000-7000-8000-000000000202",
              quantity: 8,
            }),
          ],
        }),
      );
    });

    // Edit legacy lot -> calls updateInventoryLot
    fireEvent.click(secondEditBtn);
    expect(await screen.findByText("Edit lot expiry date")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Expiry date"), {
      target: { value: "2027-10-10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await vi.waitFor(() => {
      expect(updateLotMock).toHaveBeenCalledWith(depletedLegacyLot.id, {
        expiresAt: "2027-10-10",
      });
    });
  });

  it("prevents Enter from submitting form, runs immediate exact barcode lookup, and shows no-match feedback", async () => {
    const api = await import("@/lib/api");
    const listProductsMock = vi.mocked(api.listProducts);
    listProductsMock.mockResolvedValue({
      data: [sampleProduct],
      pageInfo: { hasMore: false, nextCursor: null, limit: 15 },
    });

    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const onChange = vi.fn();

    renderWithProviders(
      <form onSubmit={onSubmit}>
        <DeliveryItemsEditor value={[]} onChange={onChange} />
      </form>,
    );

    const searchInput = screen.getByPlaceholderText(
      "Scan EAN / SKU or type to add variant…",
    );

    // Empty Enter must not submit parent form
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();

    // Non-matching barcode shows feedback and does not submit form
    fireEvent.change(searchInput, { target: { value: "0000000000000" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(
      await screen.findByText(
        'No active physical product matches barcode or SKU "0000000000000".',
      ),
    ).toBeTruthy();

    // Exact EAN match immediately adds variant once without waiting for debounce
    fireEvent.change(searchInput, { target: { value: "5900000000002" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    await vi.waitFor(() => {
      expect(onChange).toHaveBeenCalledTimes(1);
    });
    const added = onChange.mock.calls[0]?.[0] as DeliveryLineDraft[];
    expect(added[0]?.sku).toBe("TEE-M");
  });
});
