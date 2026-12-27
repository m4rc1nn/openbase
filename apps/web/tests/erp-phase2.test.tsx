import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import enMessages from "../messages/en.json";
import plMessages from "../messages/pl.json";
import { ToastProvider } from "@/components/openbase/toast-provider";
import { DeliveryItemsEditor } from "@/features/deliveries/delivery-items-editor";
import {
  isVariantFieldDirty,
  validateVariantDraft,
  variantRowToDraft,
} from "@/features/products/bulk-edit/variants-config";
import {
  ProductStatus,
  type BulkEditProductPreviewRow,
} from "@openbase/contracts";

function makeDeliveryLine(key: string, quantity = 1) {
  return {
    localKey: key,
    variantId: `var-${key}`,
    productId: `prod-${key}`,
    productName: `Product ${key}`,
    variantName: `Variant ${key}`,
    sku: `SKU-${key}`,
    ean: null,
    imageUrl: null,
    quantity,
    consumedQuantity: 0,
    remainingQuantity: 0,
    currentOnHand: 5,
    expiresAt: "",
    unitPurchasePriceGross: "10.00",
    currency: "PLN",
  };
}

function renderEditor(locale: "en" | "pl", ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === "pl" ? plMessages : enMessages}
      >
        <ToastProvider>{ui}</ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("Phase 2 ERP editor safeguards", () => {
  it("moves focus down on Enter in delivery qty input instead of submitting", () => {
    const onFormSubmit = vi.fn((event: React.FormEvent) =>
      event.preventDefault(),
    );
    const onChange = vi.fn();

    renderEditor(
      "en",
      <form onSubmit={onFormSubmit}>
        <DeliveryItemsEditor
          value={[makeDeliveryLine("1", 2), makeDeliveryLine("2", 4)]}
          onChange={onChange}
        />
      </form>,
    );

    const qty1 = document.querySelector<HTMLInputElement>(
      '[data-delivery-col="qty"][data-delivery-row-idx="0"]',
    );
    const qty2 = document.querySelector<HTMLInputElement>(
      '[data-delivery-col="qty"][data-delivery-row-idx="1"]',
    );
    expect(qty1).toBeTruthy();
    expect(qty2).toBeTruthy();

    if (!qty1 || !qty2) {
      throw new Error("Expected both quantity inputs to render");
    }

    qty1.focus();
    fireEvent.keyDown(qty1, { key: "Enter" });

    expect(onFormSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(qty2);
  });

  it("allows clearing quantity during typing without snapping back until blur", () => {
    const onChange = vi.fn();
    renderEditor(
      "pl",
      <DeliveryItemsEditor
        value={[makeDeliveryLine("1", 1)]}
        onChange={onChange}
      />,
    );

    const qty = document.querySelector<HTMLInputElement>(
      '[data-delivery-col="qty"][data-delivery-row-idx="0"]',
    );
    if (!qty) {
      throw new Error("Expected quantity input to render");
    }
    fireEvent.change(qty, { target: { value: "" } });
    expect(qty.value).toBe("");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(qty, { target: { value: "50" } });
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ quantity: 50 }),
    ]);

    fireEvent.change(qty, { target: { value: "" } });
    fireEvent.blur(qty);
    expect(qty.value).toBe("1");
  });

  it("keeps Search and Browse storage controls on one non-wrapping row", () => {
    renderEditor("en", <DeliveryItemsEditor value={[]} onChange={vi.fn()} />);

    const browseButton = screen.getByRole("button", { name: "Browse storage" });
    expect(browseButton.parentElement?.className).toContain("flex-nowrap");
  });

  it("accepts Polish comma decimals in bulk-edit variant validation and dirty checks", () => {
    const baseline: BulkEditProductPreviewRow = {
      variantId: "v-1",
      productId: "p-1",
      productName: "Tea",
      productStatus: ProductStatus.ACTIVE,
      variantName: "Green Tea",
      sku: "TEA-1",
      ean: null,
      productImageUrl: null,
      variantImageUrl: null,
      priceGross: "19.99",
      currency: "PLN",
      vatRate: "8.00",
      purchasePriceGross: "10.00",
      stockOnHand: 5,
      stockReserved: 0,
      stockVersion: 1,
      minStockAlert: null,
      updatedAt: "2026-12-27T00:00:00.000Z",
    };

    const sameCommaDraft = {
      ...variantRowToDraft(baseline),
      priceGross: "19,99",
      purchasePriceGross: "10,00",
      vatRate: "8,00",
    };

    expect(isVariantFieldDirty("priceGross", sameCommaDraft, baseline)).toBe(
      false,
    );
    expect(
      validateVariantDraft(sameCommaDraft, baseline, true, true, true),
    ).toEqual({});

    const changedCommaDraft = { ...sameCommaDraft, priceGross: "24,50" };
    expect(isVariantFieldDirty("priceGross", changedCommaDraft, baseline)).toBe(
      true,
    );
    expect(
      validateVariantDraft(changedCommaDraft, baseline, true, true, true),
    ).toEqual({});
  });
});
