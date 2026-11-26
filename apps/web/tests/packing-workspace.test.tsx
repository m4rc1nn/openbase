import { useState } from "react";
import {
  OrderStatus,
  PaymentStatus,
  type OrderDetailResponse,
} from "@openbase/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PackingWorkspace } from "@/features/packing/packing-workspace";
import * as soundModule from "@/features/packing/sound-feedback";
import type { PackedQuantitiesMap } from "@/features/packing/packing-state";
import { createTestWrapper } from "./test-utils";

function makeDetail(
  status: OrderStatus = OrderStatus.PAID,
): OrderDetailResponse {
  return {
    order: {
      id: "01900000-0000-7000-8000-000000000001",
      accountId: "01900000-0000-7000-8000-000000000010",
      integrationId: "01900000-0000-7000-8000-000000000020",
      externalOrderId: "ALG-PACK-1",
      status,
      paymentStatus: PaymentStatus.PAID,
      customerName: "Anna Nowak",
      customerEmail: "anna@example.test",
      customerPhone: "+48500100200",
      deliveryAddress: {
        name: "Anna Nowak",
        street: "Zlota",
        buildingNumber: "44",
        postalCode: "00-110",
        city: "Warszawa",
        countryCode: "PL",
      },
      invoiceAddress: null,
      pickupPointId: "WAW22M",
      totalGross: "199.00",
      currency: "PLN",
      metadata: {},
      externalCreatedAt: null,
      createdAt: "2026-11-26T12:00:00.000Z",
      updatedAt: "2026-11-26T12:00:00.000Z",
    },
    items: [
      {
        id: "item-1",
        orderId: "01900000-0000-7000-8000-000000000001",
        sku: "KB-01",
        ean: "5900000000011",
        name: "Mechanical Keyboard",
        quantity: 2,
        unitPriceGross: "99.50",
        vatRate: "23",
        metadata: {},
        createdAt: "2026-11-26T12:00:00.000Z",
      },
    ],
    statusHistory: [],
    shipment: null,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PackingWorkspace manual verification", () => {
  it("tracks manual quantity updates, rejects over-packing, plays sound feedback, and unlocks Mark Packed only when complete", () => {
    const confirmSpy = vi
      .spyOn(soundModule, "playPackingConfirmSound")
      .mockReturnValue(true);
    const errorSpy = vi
      .spyOn(soundModule, "playPackingErrorSound")
      .mockReturnValue(true);
    const onMarkAsPacked = vi.fn();

    function Harness() {
      const [packed, setPacked] = useState<PackedQuantitiesMap>({});
      return (
        <PackingWorkspace
          detail={makeDetail(OrderStatus.PAID)}
          packedByItemId={packed}
          soundEnabled={true}
          isMarkingPacked={false}
          markPackedError={null}
          onUpdateItemQuantity={(itemId, qty) =>
            setPacked((prev) => ({ ...prev, [itemId]: qty }))
          }
          onResetAllQuantities={() => setPacked({})}
          onMarkAsPacked={onMarkAsPacked}
        />
      );
    }

    render(<Harness />, { wrapper: createTestWrapper({ locale: "en" }) });

    const markPackedBtn = screen.getByRole("button", {
      name: /mark order as packed/i,
    }) as HTMLButtonElement;
    expect(markPackedBtn.disabled).toBe(true);

    const incBtn = screen.getByRole("button", {
      name: /increase packed quantity for mechanical keyboard/i,
    });
    const decBtn = screen.getByRole("button", {
      name: /decrease packed quantity for mechanical keyboard/i,
    });

    // Cannot go below 0
    fireEvent.click(decBtn);
    expect(screen.getByText(/enter a whole number/i)).toBeDefined();
    expect(errorSpy).toHaveBeenCalledWith(true);

    // Increment twice to reach 2/2
    fireEvent.click(incBtn);
    expect(confirmSpy).toHaveBeenCalledWith(true);
    expect(markPackedBtn.disabled).toBe(true);

    fireEvent.click(incBtn);
    expect(screen.getByText(/all items verified/i)).toBeDefined();
    expect(markPackedBtn.disabled).toBe(false);

    // Attempt over-packing via +1
    fireEvent.click(incBtn);
    expect(
      screen.getByText(/cannot exceed required quantity \(2\)/i),
    ).toBeDefined();
    expect(errorSpy).toHaveBeenCalledTimes(2);

    // Manual reset clears back to 0 and disables Mark Packed again
    fireEvent.click(screen.getByRole("button", { name: /^reset$/i }));
    expect(markPackedBtn.disabled).toBe(true);

    // Complete via direct manual input
    const qtyInput = screen.getByLabelText(
      /^packed quantity for mechanical keyboard$/i,
    );
    fireEvent.change(qtyInput, { target: { value: "2" } });
    expect(markPackedBtn.disabled).toBe(false);

    fireEvent.click(markPackedBtn);
    expect(onMarkAsPacked).toHaveBeenCalledTimes(1);
  });
});
