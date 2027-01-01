import {
  OrderStatus,
  PaymentStatus,
  type OrderShipmentSummary,
  type OrderSummary,
} from "@openbase/contracts";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OrderShippingPanel } from "@/features/orders/order-shipping-panel";
import { createTestWrapper } from "./test-utils";

function makeOrder(): OrderSummary {
  return {
    id: "ord-1",
    accountId: "acc-1",
    integrationId: "int-1",
    externalOrderId: "EXT-1",
    status: OrderStatus.DISPATCHED,
    paymentStatus: PaymentStatus.PAID,
    customerName: "Jan Kowalski",
    customerEmail: "jan@example.test",
    customerPhone: "+48123456789",
    deliveryAddress: {
      name: "Jan Kowalski",
      street: "Marszalkowska",
      buildingNumber: "10",
      postalCode: "00-001",
      city: "Warszawa",
      countryCode: "PL",
    },
    invoiceAddress: null,
    pickupPointId: null,
    totalGross: "64.24",
    currency: "PLN",
    itemsCount: 1,
    totalUnits: 1,
    metadata: {},
    externalCreatedAt: null,
    createdAt: "2026-12-16T12:09:00.000Z",
    updatedAt: "2026-12-20T19:50:00.000Z",
  };
}

function makeShipment(
  overrides: Partial<OrderShipmentSummary> = {},
): OrderShipmentSummary {
  return {
    id: "ship-1",
    carrier: "ALLEGRO",
    trackingNumber: "AD043XDTXW0FZ4X97",
    trackingUrl: null,
    status: "IN_TRANSIT",
    labelFormat: null,
    hasLabel: false,
    ...overrides,
  };
}

describe("OrderShippingPanel", () => {
  it("explains that the label is only available in the creating system for external shipments without a label", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <OrderShippingPanel order={makeOrder()} shipment={makeShipment()} />
      </Wrapper>,
    );

    expect(
      screen.getByText(
        "Label is only available in the system where the shipment was created.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("link", { name: /open to print/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /download pdf/i })).toBeNull();
  });

  it("shows generic label unavailable text when the shipment is cancelled", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <OrderShippingPanel
          order={makeOrder()}
          shipment={makeShipment({ status: "CANCELLED" })}
        />
      </Wrapper>,
    );

    expect(screen.getByText("Label not available")).toBeDefined();
  });

  it("renders human-readable Przesyłki z ERLI carrier name with no internal code", () => {
    const Wrapper = createTestWrapper();
    render(
      <Wrapper>
        <OrderShippingPanel
          order={makeOrder()}
          shipment={makeShipment({
            carrier: "ERLI_SHIPPING",
            hasLabel: true,
            labelFormat: "PDF",
          })}
        />
      </Wrapper>,
    );

    expect(screen.getByText("Przesyłki z ERLI")).toBeDefined();
    expect(screen.queryByText("ERLI_SHIPPING")).toBeNull();
  });
});
