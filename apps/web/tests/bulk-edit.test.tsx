import { ProductStatus } from "@openbase/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/openbase/toast-provider";
import { BulkEditWorkspace } from "@/features/products/bulk-edit-workspace";
import { useUiStore } from "@/stores/ui-store";
import { createTestWrapper } from "./test-utils";

const mockPreviewBulkEditProducts = vi.fn();
const mockBulkEditProducts = vi.fn();

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("ids=prod-1,prod-2"),
}));

vi.mock("@/lib/api/products", () => ({
  previewBulkEditProducts: (...args: unknown[]) =>
    mockPreviewBulkEditProducts(...args),
  bulkEditProducts: (...args: unknown[]) => mockBulkEditProducts(...args),
}));

describe("BulkEditWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUiStore.getState().resetUiPreferences();
  });

  it("edits core products with dynamic field toggles, text search, and Excel paste without Revert all or Copy 1st down", async () => {
    mockPreviewBulkEditProducts.mockResolvedValue({
      canEditCatalog: true,
      canEditStock: true,
      purchaseCostEnabled: false,
      totalProductsCount: 2,
      coreProducts: [
        {
          productId: "prod-1",
          name: "Coffee Arabica",
          category: "Coffee",
          description: null,
          imageUrl: null,
          status: ProductStatus.ACTIVE,
          variantCount: 1,
          singleVariantId: "var-1",
          singleVariantName: "Coffee Arabica",
          singleVariantUpdatedAt: "2026-12-22T12:00:00.000Z",
          updatedAt: "2026-12-22T12:00:00.000Z",
        },
        {
          productId: "prod-2",
          name: "Coffee Robusta",
          category: "Tea",
          description: null,
          imageUrl: null,
          status: ProductStatus.ACTIVE,
          variantCount: 2,
          singleVariantId: null,
          singleVariantName: null,
          singleVariantUpdatedAt: null,
          updatedAt: "2026-12-22T12:00:00.000Z",
        },
      ],
      rows: [
        {
          productId: "prod-1",
          productName: "Coffee Arabica",
          productStatus: ProductStatus.ACTIVE,
          productImageUrl: null,
          variantId: "var-1",
          variantName: "Coffee Arabica",
          variantImageUrl: null,
          sku: "SKU-1",
          ean: null,
          vatRate: "23.00",
          purchasePriceGross: null,
          priceGross: "49.99",
          currency: "PLN",
          updatedAt: "2026-12-22T12:00:00.000Z",
          stockOnHand: 10,
          stockReserved: 0,
          stockVersion: 1,
        },
      ],
    });

    mockBulkEditProducts.mockResolvedValue({
      replayed: false,
      updatedCount: 2,
      conflictCount: 0,
      errorCount: 0,
      coreProductResults: [
        {
          productId: "prod-1",
          status: "UPDATED",
          latestValues: {
            name: "PalarniaX Arabica",
            category: "Coffee",
            description: null,
            status: ProductStatus.ACTIVE,
            updatedAt: "2026-12-22T12:05:00.000Z",
            singleVariantName: "PalarniaX Arabica",
            singleVariantUpdatedAt: "2026-12-22T12:05:00.000Z",
          },
        },
        {
          productId: "prod-2",
          status: "UPDATED",
          latestValues: {
            name: "PalarniaX Robusta",
            category: "Coffee",
            description: null,
            status: ProductStatus.ACTIVE,
            updatedAt: "2026-12-22T12:05:00.000Z",
            singleVariantName: null,
            singleVariantUpdatedAt: null,
          },
        },
      ],
      results: [],
    });

    render(
      <ToastProvider>
        <BulkEditWorkspace />
      </ToastProvider>,
      {
        wrapper: createTestWrapper({ locale: "en" }),
      },
    );

    const nameInput1 = await screen.findByLabelText(
      "Coffee Arabica Product name",
    );
    expect((nameInput1 as HTMLInputElement).value).toBe("Coffee Arabica");

    // Toggle Category field pill on
    fireEvent.click(screen.getByRole("button", { name: "Category" }));
    expect(
      await screen.findByLabelText("Coffee Arabica Category"),
    ).toBeDefined();

    // Shared PageHeader + BackLink rendered
    const backLink = screen.getByRole("link", { name: "Back to Products" });
    expect(backLink.getAttribute("href")).toBe("/products");

    // Unsafe/unwanted controls and tab helper text are not rendered
    expect(screen.queryByRole("button", { name: /Revert all/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Copy 1st down/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Modified \(/i })).toBeNull();
    expect(screen.queryByText(/1 row per product/i)).toBeNull();
    expect(screen.queryByText(/1 row per sellable variant/i)).toBeNull();

    // Excel paste tip is visible and misleading catalog-only notice is not rendered
    expect(
      screen.getByText(
        "Tip: Paste a column from Excel or Google Sheets (Ctrl+V).",
      ),
    ).toBeDefined();
    expect(
      screen.queryByText(/Catalog changes apply to OpenBase only/i),
    ).toBeNull();

    // Table search filters rows and displays "Showing X of Y"
    const searchInput = screen.getByLabelText("Filter products in this table…");
    fireEvent.change(searchInput, { target: { value: "Robusta" } });
    expect(screen.getByText("Showing 1 of 2")).toBeDefined();
    expect(screen.queryByLabelText("Coffee Arabica Product name")).toBeNull();
    expect(screen.getByLabelText("Coffee Robusta Product name")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    const restoredNameInput1 = screen.getByLabelText(
      "Coffee Arabica Product name",
    ) as HTMLInputElement;
    expect(restoredNameInput1).toBeDefined();

    // Vertical Excel paste onto Product name fills both rows
    fireEvent.paste(restoredNameInput1, {
      clipboardData: {
        getData: () => "PalarniaX Arabica\nPalarniaX Robusta\n",
      },
    });
    expect(restoredNameInput1.value).toBe("PalarniaX Arabica");
    expect(
      (screen.getByLabelText("Coffee Robusta Product name") as HTMLInputElement)
        .value,
    ).toBe("PalarniaX Robusta");

    // Edit Category on row 2 directly
    const catInput2 = screen.getByLabelText("Coffee Robusta Category");
    fireEvent.change(catInput2, { target: { value: "Coffee" } });
    expect((catInput2 as HTMLInputElement).value).toBe("Coffee");

    // Save changes
    const saveButton = screen.getByRole("button", {
      name: /Save changes \(2\)/i,
    });
    fireEvent.click(saveButton);
    const confirmBtn = await screen.findByRole("button", {
      name: "Save changes",
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockBulkEditProducts).toHaveBeenCalledTimes(1);
    });
    expect(mockBulkEditProducts.mock.calls[0]?.[0]).toMatchObject({
      coreProducts: [
        {
          productId: "prod-1",
          name: "PalarniaX Arabica",
          syncSingleVariantName: true,
        },
        {
          productId: "prod-2",
          name: "PalarniaX Robusta",
          category: "Coffee",
        },
      ],
    });
  });

  it("tracks dirty variant rows, validates price, handles conflicts, and respects stock permissions", async () => {
    mockPreviewBulkEditProducts.mockResolvedValue({
      canEditCatalog: true,
      canEditStock: true,
      purchaseCostEnabled: false,
      totalProductsCount: 1,
      coreProducts: [
        {
          productId: "prod-1",
          name: "Apple iPhone 17 Pro",
          category: null,
          description: null,
          imageUrl: null,
          status: ProductStatus.ACTIVE,
          variantCount: 1,
          singleVariantId: "var-1",
          singleVariantName: "256GB",
          singleVariantUpdatedAt: "2026-11-28T12:00:00.000Z",
          updatedAt: "2026-11-28T12:00:00.000Z",
        },
      ],
      rows: [
        {
          productId: "prod-1",
          productName: "Apple iPhone 17 Pro",
          productStatus: ProductStatus.ACTIVE,
          productImageUrl: null,
          variantId: "var-1",
          variantName: "256GB",
          variantImageUrl: null,
          sku: "SKU-IP17",
          ean: "5901234567890",
          vatRate: "23.00",
          purchasePriceGross: null,
          priceGross: "4999.00",
          currency: "PLN",
          updatedAt: "2026-11-28T12:00:00.000Z",
          stockOnHand: 10,
          stockReserved: 1,
          stockVersion: 3,
        },
      ],
    });

    mockBulkEditProducts.mockResolvedValue({
      replayed: false,
      updatedCount: 0,
      conflictCount: 1,
      errorCount: 0,
      results: [
        {
          productId: "prod-1",
          variantId: "var-1",
          status: "CONFLICT",
          conflictFields: ["STOCK"],
          error: "Stale stockVersion",
          latestValues: {
            variantName: "256GB",
            sku: "SKU-IP17",
            ean: "5901234567890",
            vatRate: "23.00",
            purchasePriceGross: null,
            priceGross: "5099.00",
            currency: "PLN",
            updatedAt: "2026-11-28T12:05:00.000Z",
            stockOnHand: 14,
            stockVersion: 4,
          },
        },
      ],
    });

    render(
      <ToastProvider>
        <BulkEditWorkspace />
      </ToastProvider>,
      {
        wrapper: createTestWrapper({ locale: "en" }),
      },
    );

    // Switch to Variants tab and toggle Price (gross) + Stock (MAIN)
    const variantsTab = await screen.findByRole("button", {
      name: /Variants \(1\)/i,
    });
    fireEvent.click(variantsTab);

    fireEvent.click(screen.getByRole("button", { name: "Price (gross)" }));
    fireEvent.click(screen.getByRole("button", { name: "In stock" }));

    const priceInput = await screen.findByLabelText(
      "Apple iPhone 17 Pro Price (gross)",
    );
    expect((priceInput as HTMLInputElement).value).toBe("4999.00");

    // Invalid negative price -> Save disabled
    fireEvent.change(priceInput, { target: { value: "-5" } });
    expect(screen.getByText("Price must be 0 or greater.")).toBeDefined();
    const saveButton = screen.getByRole("button", {
      name: /Save changes \(1\)/i,
    });
    expect((saveButton as HTMLButtonElement).disabled).toBe(true);

    // Fix price and update stock -> Save enabled
    fireEvent.change(priceInput, { target: { value: "5199.00" } });
    const stockInput = screen.getByLabelText("Apple iPhone 17 Pro In stock");
    fireEvent.change(stockInput, { target: { value: "12" } });
    expect(screen.getByText("was 10")).toBeDefined();
    expect((saveButton as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(saveButton);
    const confirmBtn = await screen.findByRole("button", {
      name: "Save changes",
    });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockBulkEditProducts).toHaveBeenCalledTimes(1);
    });

    // Conflict banner appears with server baseline apply button
    expect(await screen.findByText("Concurrent edit conflict")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Use saved values" }));

    await waitFor(() => {
      expect((priceInput as HTMLInputElement).value).toBe("5099.00");
      expect((stockInput as HTMLInputElement).value).toBe("14");
    });
  });

  it("hides stock field pill when user lacks inventory:write", async () => {
    mockPreviewBulkEditProducts.mockResolvedValue({
      canEditCatalog: true,
      canEditStock: false,
      purchaseCostEnabled: false,
      totalProductsCount: 1,
      coreProducts: [],
      rows: [
        {
          productId: "prod-1",
          productName: "Apple iPhone 17 Pro",
          productStatus: ProductStatus.ACTIVE,
          variantId: "var-1",
          variantName: "256GB",
          sku: "SKU-IP17",
          ean: null,
          priceGross: "4999.00",
          currency: "PLN",
          updatedAt: "2026-11-28T12:00:00.000Z",
          stockOnHand: null,
          stockReserved: null,
          stockVersion: null,
        },
      ],
    });

    render(
      <ToastProvider>
        <BulkEditWorkspace />
      </ToastProvider>,
      {
        wrapper: createTestWrapper({ locale: "en" }),
      },
    );

    const variantsTab = await screen.findByRole("button", {
      name: /Variants \(1\)/i,
    });
    fireEvent.click(variantsTab);

    expect(screen.queryByRole("button", { name: "In stock" })).toBeNull();
    expect(screen.queryByText(/items loaded/i)).toBeNull();
    expect(screen.queryByText("Catalog editable")).toBeNull();
    expect(screen.queryByText("Stock editable")).toBeNull();
    expect(screen.queryByText("Stock read-only")).toBeNull();
  });

  it("discards core product field edits when that field is removed from Fields to edit", async () => {
    mockPreviewBulkEditProducts.mockResolvedValue({
      canEditCatalog: true,
      canEditStock: true,
      purchaseCostEnabled: false,
      totalProductsCount: 1,
      coreProducts: [
        {
          productId: "prod-1",
          name: "Coffee Arabica",
          category: "Coffee",
          description: null,
          imageUrl: null,
          status: ProductStatus.ACTIVE,
          variantCount: 1,
          singleVariantId: "var-1",
          singleVariantName: "Coffee Arabica",
          singleVariantUpdatedAt: "2026-12-22T12:00:00.000Z",
          updatedAt: "2026-12-22T12:00:00.000Z",
        },
      ],
      rows: [
        {
          productId: "prod-1",
          productName: "Coffee Arabica",
          productStatus: ProductStatus.ACTIVE,
          productImageUrl: null,
          variantId: "var-1",
          variantName: "Coffee Arabica",
          variantImageUrl: null,
          sku: "SKU-1",
          ean: null,
          vatRate: "23.00",
          purchasePriceGross: null,
          priceGross: "49.99",
          currency: "PLN",
          updatedAt: "2026-12-22T12:00:00.000Z",
          stockOnHand: 10,
          stockReserved: 0,
          stockVersion: 1,
        },
      ],
    });

    mockBulkEditProducts.mockResolvedValue({
      replayed: false,
      updatedCount: 1,
      conflictCount: 0,
      errorCount: 0,
      coreProductResults: [
        {
          productId: "prod-1",
          status: "UPDATED",
          latestValues: {
            name: "Coffee Arabica Renamed",
            category: "Coffee",
            description: null,
            status: ProductStatus.ACTIVE,
            updatedAt: "2026-12-22T12:05:00.000Z",
            singleVariantName: "Coffee Arabica Renamed",
            singleVariantUpdatedAt: "2026-12-22T12:05:00.000Z",
          },
        },
      ],
      results: [],
    });

    render(
      <ToastProvider>
        <BulkEditWorkspace />
      </ToastProvider>,
      {
        wrapper: createTestWrapper({ locale: "en" }),
      },
    );

    await screen.findByLabelText("Coffee Arabica Product name");
    fireEvent.click(screen.getByRole("button", { name: "Category" }));
    const categoryInput = await screen.findByLabelText(
      "Coffee Arabica Category",
    );

    // Edit only Category first, then remove Category -> Save disabled (0 dirty)
    fireEvent.change(categoryInput, { target: { value: "Beverages" } });
    expect(
      screen.getByRole("button", { name: /Save changes \(1\)/i }),
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Category" }));
    const saveDisabledBtn = screen.getByRole("button", {
      name: /Save changes \(0\)/i,
    }) as HTMLButtonElement;
    expect(saveDisabledBtn.disabled).toBe(true);

    // Re-enable Category -> unsaved draft is preserved when toggling visibility off and back on
    fireEvent.click(screen.getByRole("button", { name: "Category" }));
    const restoredCategory = await screen.findByLabelText(
      "Coffee Arabica Category",
    );
    expect((restoredCategory as HTMLInputElement).value).toBe("Beverages");

    fireEvent.change(screen.getByLabelText("Coffee Arabica Product name"), {
      target: { value: "Coffee Arabica Renamed" },
    });
    fireEvent.change(restoredCategory, { target: { value: "Beverages" } });

    fireEvent.click(screen.getByRole("button", { name: "Category" }));

    const saveBtn = screen.getByRole("button", {
      name: /Save changes \(1\)/i,
    }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);
    fireEvent.click(
      await screen.findByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(mockBulkEditProducts).toHaveBeenCalledTimes(1);
    });
    const payload = mockBulkEditProducts.mock.calls[0]?.[0] as {
      coreProducts?: Array<Record<string, unknown>>;
    };
    expect(payload.coreProducts?.[0]).toMatchObject({
      productId: "prod-1",
      name: "Coffee Arabica Renamed",
    });
    expect(payload.coreProducts?.[0]).not.toHaveProperty("category");
  });

  it("hides stock reason, discards stock edit, and clears removed field validation errors in Variants", async () => {
    mockPreviewBulkEditProducts.mockResolvedValue({
      canEditCatalog: true,
      canEditStock: true,
      purchaseCostEnabled: false,
      totalProductsCount: 1,
      coreProducts: [
        {
          productId: "prod-1",
          name: "Apple iPhone 17 Pro",
          category: null,
          description: null,
          imageUrl: null,
          status: ProductStatus.ACTIVE,
          variantCount: 1,
          singleVariantId: "var-1",
          singleVariantName: "256GB",
          singleVariantUpdatedAt: "2026-11-28T12:00:00.000Z",
          updatedAt: "2026-11-28T12:00:00.000Z",
        },
      ],
      rows: [
        {
          productId: "prod-1",
          productName: "Apple iPhone 17 Pro",
          productStatus: ProductStatus.ACTIVE,
          productImageUrl: null,
          variantId: "var-1",
          variantName: "256GB",
          variantImageUrl: null,
          sku: "SKU-IP17",
          ean: "5901234567890",
          vatRate: "23.00",
          purchasePriceGross: null,
          priceGross: "4999.00",
          currency: "PLN",
          updatedAt: "2026-11-28T12:00:00.000Z",
          stockOnHand: 10,
          stockReserved: 1,
          stockVersion: 3,
        },
      ],
    });

    mockBulkEditProducts.mockResolvedValue({
      replayed: false,
      updatedCount: 1,
      conflictCount: 0,
      errorCount: 0,
      results: [
        {
          productId: "prod-1",
          variantId: "var-1",
          status: "UPDATED",
          latestValues: {
            variantName: "512GB",
            sku: "SKU-IP17",
            ean: "5901234567890",
            vatRate: "23.00",
            purchasePriceGross: null,
            priceGross: "4999.00",
            currency: "PLN",
            updatedAt: "2026-11-28T12:05:00.000Z",
            stockOnHand: 10,
            stockVersion: 3,
          },
        },
      ],
    });

    render(
      <ToastProvider>
        <BulkEditWorkspace />
      </ToastProvider>,
      {
        wrapper: createTestWrapper({ locale: "en" }),
      },
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Variants \(1\)/i }),
    );

    const variantNameInput = await screen.findByLabelText(
      "Apple iPhone 17 Pro Variant name",
    );
    fireEvent.click(screen.getByRole("button", { name: "In stock" }));
    fireEvent.click(screen.getByRole("button", { name: "Price (gross)" }));

    // Edit stock -> stock reason input appears inside confirmation dialog
    const stockInput = await screen.findByLabelText(
      "Apple iPhone 17 Pro In stock",
    );
    fireEvent.change(stockInput, { target: { value: "25" } });
    fireEvent.click(
      screen.getByRole("button", { name: /Save changes \(1\)/i }),
    );
    const reasonInput = await screen.findByLabelText(
      /Stock adjustment reason/i,
    );
    fireEvent.change(reasonInput, { target: { value: "Cycle count" } });
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));

    // Remove Stock (MAIN) -> Save returns to 0 dirty
    fireEvent.click(screen.getByRole("button", { name: "In stock" }));
    expect(
      (
        screen.getByRole("button", {
          name: /Save changes \(0\)/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // Re-enable Stock (MAIN) -> unsaved draft 25 is preserved
    fireEvent.click(screen.getByRole("button", { name: "In stock" }));
    const restoredStock = await screen.findByLabelText(
      "Apple iPhone 17 Pro In stock",
    );
    expect((restoredStock as HTMLInputElement).value).toBe("25");
    fireEvent.click(screen.getByRole("button", { name: "In stock" }));

    // Enter invalid price + valid variantName, then remove Price (gross) -> validation clears and Save works
    fireEvent.change(variantNameInput, { target: { value: "512GB" } });
    const priceInput = screen.getByLabelText(
      "Apple iPhone 17 Pro Price (gross)",
    );
    fireEvent.change(priceInput, { target: { value: "-5" } });
    expect(screen.getByText("Price must be 0 or greater.")).toBeDefined();
    expect(
      (
        screen.getByRole("button", {
          name: /Save changes \(1\)/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Price (gross)" }));
    expect(screen.queryByText("Price must be 0 or greater.")).toBeNull();

    const saveBtn = screen.getByRole("button", {
      name: /Save changes \(1\)/i,
    }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);
    fireEvent.click(
      await screen.findByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(mockBulkEditProducts).toHaveBeenCalledTimes(1);
    });
    const payload = mockBulkEditProducts.mock.calls[0]?.[0] as {
      reason?: string;
      rows?: Array<Record<string, unknown>>;
    };
    expect(payload.reason).toBeUndefined();
    expect(payload.rows?.[0]).toMatchObject({
      variantId: "var-1",
      variantName: "512GB",
    });
    expect(payload.rows?.[0]).not.toHaveProperty("stockQuantity");
    expect(payload.rows?.[0]).not.toHaveProperty("expectedStockVersion");
    expect(payload.rows?.[0]).not.toHaveProperty("priceGross");
  });

  it("keeps multiline paste inside Description textarea and syncs Variant baseline after Core save", async () => {
    mockPreviewBulkEditProducts.mockResolvedValue({
      canEditCatalog: true,
      canEditStock: true,
      purchaseCostEnabled: false,
      totalProductsCount: 2,
      coreProducts: [
        {
          productId: "prod-1",
          name: "Coffee Arabica",
          category: "Coffee",
          description: null,
          imageUrl: null,
          status: ProductStatus.ACTIVE,
          variantCount: 1,
          singleVariantId: "var-1",
          singleVariantName: "Coffee Arabica",
          singleVariantUpdatedAt: "2026-12-22T12:00:00.000Z",
          updatedAt: "2026-12-22T12:00:00.000Z",
        },
        {
          productId: "prod-2",
          name: "Coffee Robusta",
          category: "Coffee",
          description: "Original second description",
          imageUrl: null,
          status: ProductStatus.ACTIVE,
          variantCount: 2,
          singleVariantId: null,
          singleVariantName: null,
          singleVariantUpdatedAt: null,
          updatedAt: "2026-12-22T12:00:00.000Z",
        },
      ],
      rows: [
        {
          productId: "prod-1",
          productName: "Coffee Arabica",
          productStatus: ProductStatus.ACTIVE,
          productImageUrl: null,
          variantId: "var-1",
          variantName: "Coffee Arabica",
          variantImageUrl: null,
          sku: "SKU-1",
          ean: null,
          vatRate: "23.00",
          purchasePriceGross: null,
          priceGross: "49.99",
          currency: "PLN",
          updatedAt: "2026-12-22T12:00:00.000Z",
          stockOnHand: 10,
          stockReserved: 0,
          stockVersion: 1,
        },
      ],
    });

    mockBulkEditProducts.mockResolvedValue({
      replayed: false,
      updatedCount: 1,
      conflictCount: 0,
      errorCount: 0,
      coreProductResults: [
        {
          productId: "prod-1",
          status: "UPDATED",
          latestValues: {
            name: "Coffee Arabica Gold",
            category: "Coffee",
            description: null,
            status: ProductStatus.ACTIVE,
            updatedAt: "2026-12-22T12:10:00.000Z",
            singleVariantName: "Coffee Arabica Gold",
            singleVariantUpdatedAt: "2026-12-22T12:10:00.000Z",
          },
        },
      ],
      results: [],
    });

    render(
      <ToastProvider>
        <BulkEditWorkspace />
      </ToastProvider>,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    const nameInput1 = await screen.findByLabelText(
      "Coffee Arabica Product name",
    );
    fireEvent.click(screen.getByRole("button", { name: "Description" }));
    const desc1 = await screen.findByLabelText("Coffee Arabica Description");
    const desc2 = screen.getByLabelText(
      "Coffee Robusta Description",
    ) as HTMLTextAreaElement;

    // Multiline paste in Description must not overwrite row 2
    fireEvent.paste(desc1, {
      clipboardData: { getData: () => "Line 1\nLine 2" },
    });
    expect(desc2.value).toBe("Original second description");

    // Save Core name with syncSingleVariantName -> Variants tab reflects updated name & timestamp
    fireEvent.change(nameInput1, { target: { value: "Coffee Arabica Gold" } });
    fireEvent.click(
      screen.getByRole("button", { name: /Save changes \(1\)/i }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Save changes" }),
    );

    await waitFor(() => {
      expect(mockBulkEditProducts).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: /Variants \(1\)/i }));
    const variantNameInput = (await screen.findByLabelText(
      "Coffee Arabica Gold Variant name",
    )) as HTMLInputElement;
    expect(variantNameInput.value).toBe("Coffee Arabica Gold");
  });

  it("renders stacked mobile cards with selected editable fields when viewport is mobile", async () => {
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 375,
    });

    try {
      mockPreviewBulkEditProducts.mockResolvedValue({
        canEditCatalog: true,
        canEditStock: true,
        purchaseCostEnabled: false,
        totalProductsCount: 1,
        coreProducts: [
          {
            productId: "prod-1",
            name: "Coffee Arabica",
            category: "Coffee",
            description: null,
            imageUrl: null,
            status: ProductStatus.ACTIVE,
            variantCount: 1,
            singleVariantId: "var-1",
            singleVariantName: "Coffee Arabica",
            singleVariantUpdatedAt: "2026-12-22T12:00:00.000Z",
            updatedAt: "2026-12-22T12:00:00.000Z",
          },
        ],
        rows: [
          {
            productId: "prod-1",
            productName: "Coffee Arabica",
            productStatus: ProductStatus.ACTIVE,
            productImageUrl: null,
            variantId: "var-1",
            variantName: "Coffee Arabica",
            variantImageUrl: null,
            sku: "SKU-1",
            ean: null,
            vatRate: "23.00",
            purchasePriceGross: null,
            priceGross: "49.99",
            currency: "PLN",
            updatedAt: "2026-12-22T12:00:00.000Z",
            stockOnHand: 10,
            stockReserved: 0,
            stockVersion: 1,
          },
        ],
      });

      render(
        <ToastProvider>
          <BulkEditWorkspace />
        </ToastProvider>,
        { wrapper: createTestWrapper({ locale: "en" }) },
      );

      const nameInput = (await screen.findByLabelText(
        "Coffee Arabica Product name",
      )) as HTMLInputElement;
      expect(nameInput.value).toBe("Coffee Arabica");
      expect(screen.queryByRole("table")).toBeNull();

      // Selecting another field pill immediately shows its input inside the mobile card
      fireEvent.click(screen.getByRole("button", { name: "Category" }));
      const categoryInput = (await screen.findByLabelText(
        "Coffee Arabica Category",
      )) as HTMLInputElement;
      expect(categoryInput.value).toBe("Coffee");

      fireEvent.change(categoryInput, { target: { value: "Specialty" } });
      expect(categoryInput.value).toBe("Specialty");
      expect(
        screen.getByRole("button", {
          name: /Revert changes for Coffee Arabica/i,
        }),
      ).toBeDefined();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: originalInnerWidth,
      });
    }
  });
});
