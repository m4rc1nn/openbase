import { ProductStatus } from "@openbase/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/openbase/toast-provider";
import { BulkEditWorkspace } from "@/features/products/bulk-edit-workspace";
import { createTestWrapper } from "./test-utils";

const mockPreviewBulkEditProducts = vi.fn();
const mockBulkEditProducts = vi.fn();
const mockListWarehouses = vi.fn();

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("ids=prod-1&warehouseId=wh-1"),
}));

vi.mock("@/lib/api/products", () => ({
  previewBulkEditProducts: (...args: unknown[]) =>
    mockPreviewBulkEditProducts(...args),
  bulkEditProducts: (...args: unknown[]) => mockBulkEditProducts(...args),
}));

vi.mock("@/lib/api/warehouses", () => ({
  listWarehouses: (...args: unknown[]) => mockListWarehouses(...args),
}));

describe("BulkEditWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListWarehouses.mockResolvedValue({
      data: [
        {
          id: "wh-1",
          accountId: "acc-1",
          code: "MAIN",
          name: "Main Warehouse",
          isDefault: true,
          isActive: true,
          createdAt: "2026-11-28T12:00:00.000Z",
          updatedAt: "2026-11-28T12:00:00.000Z",
        },
      ],
    });
  });

  it("tracks dirty rows, validates invalid price, confirms save, and handles conflicts", async () => {
    mockPreviewBulkEditProducts.mockResolvedValue({
      warehouseId: "wh-1",
      warehouseName: "Main Warehouse",
      canEditCatalog: true,
      canEditStock: true,
      rows: [
        {
          productId: "prod-1",
          productName: "Apple iPhone 17 Pro",
          productStatus: ProductStatus.ACTIVE,
          variantId: "var-1",
          variantName: "256GB",
          sku: "SKU-IP17",
          ean: "5901234567890",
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
            sku: "SKU-IP17",
            ean: "5901234567890",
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

    const priceInput = await screen.findByLabelText(
      "Apple iPhone 17 Pro Price (gross)",
    );
    expect((priceInput as HTMLInputElement).value).toBe("4999.00");

    // Enter invalid negative price -> Save button stays disabled & validation message appears
    fireEvent.change(priceInput, { target: { value: "-5" } });
    expect(screen.getByText("Price must be 0 or greater.")).toBeDefined();
    const saveButton = screen.getByRole("button", {
      name: /save 1 change/i,
    });
    expect((saveButton as HTMLButtonElement).disabled).toBe(true);

    // Fix price and update stock -> delta badge appears & Save button enables
    fireEvent.change(priceInput, { target: { value: "5199.00" } });
    const stockInput = screen.getByLabelText(
      "Apple iPhone 17 Pro Warehouse Stock",
    );
    fireEvent.change(stockInput, { target: { value: "12" } });
    expect(screen.getByText("+2")).toBeDefined();
    expect((saveButton as HTMLButtonElement).disabled).toBe(false);

    // Open confirmation dialog and submit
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
    const applyServerBtn = screen.getByRole("button", {
      name: "Apply server baseline",
    });
    fireEvent.click(applyServerBtn);

    await waitFor(() => {
      expect((priceInput as HTMLInputElement).value).toBe("5099.00");
      expect((stockInput as HTMLInputElement).value).toBe("14");
    });
  });

  it("renders read-only stock column when user lacks inventory:write", async () => {
    mockPreviewBulkEditProducts.mockResolvedValue({
      warehouseId: "wh-1",
      warehouseName: "Main Warehouse",
      canEditCatalog: true,
      canEditStock: false,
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

    expect(await screen.findByText("Catalog editable")).toBeDefined();
    expect(screen.getByText("Stock read-only")).toBeDefined();
    expect(screen.getByText("No stock access")).toBeDefined();
  });
});
