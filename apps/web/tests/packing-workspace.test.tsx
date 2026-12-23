import {
  OrderStatus,
  PaymentStatus,
  type OrderDetailResponse,
} from "@openbase/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OrderSource } from "@/features/orders/order-source";
import { PackingWorkspace } from "@/features/packing/packing-workspace";
import { ApiProblemError } from "@/lib/api/errors";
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

describe("PackingWorkspace", () => {
  it("shows item prices, shipping cost, and the source account", () => {
    const detail = makeDetail();
    const pricedDetail = {
      ...detail,
      order: {
        ...detail.order,
        metadata: { deliveryCostAmount: "12.00", deliveryCostCurrency: "PLN" },
      },
    };

    render(
      <PackingWorkspace
        detail={pricedDetail}
        sourceIntegrationName="Allegro Sklep Główny"
        sourceIntegrationProvider="ALLEGRO"
        isMarkingPacked={false}
        markPackedError={null}
        onMarkAsPacked={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "pl" }) },
    );

    expect(screen.getByText("Źródło:")).toBeDefined();
    expect(screen.getByText("Konto:")).toBeDefined();
    expect(screen.getByText("Allegro (Marketplace)")).toBeDefined();
    expect(screen.getByText("Allegro Sklep Główny")).toBeDefined();
    expect(screen.getByText(/Cena sztuki:/)).toBeDefined();
    expect(screen.getByText(/Razem:.*199,00/)).toBeDefined();
    expect(screen.getByText("Wartość produktów")).toBeDefined();
    expect(screen.getByText("Koszt wysyłki")).toBeDefined();
    expect(screen.getByText("Razem z zamówienia")).toBeDefined();
    expect(screen.getByText("12,00 zł")).toBeDefined();
  });

  it("links only Allegro orders to the source by escaped external ID", () => {
    const order = {
      ...makeDetail(OrderStatus.PAID).order,
      orderNumber: 10038,
      externalOrderId: "a+b/123&limit=1",
    };
    const { rerender } = render(<OrderSource order={order} allegro />, {
      wrapper: createTestWrapper({ locale: "pl" }),
    });
    expect(screen.getByText("#10038")).toBeDefined();
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "https://salescenter.allegro.com/orders?query=a%2Bb%2F123%26limit%3D1",
    );
    rerender(<OrderSource order={order} />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("counts one unit per scan, rejects wrong and surplus codes and gates packing", () => {
    const onMarkAsPacked = vi.fn();

    render(
      <PackingWorkspace
        detail={makeDetail(OrderStatus.PAID)}
        isMarkingPacked={false}
        markPackedError={null}
        onMarkAsPacked={onMarkAsPacked}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(screen.getByText("Anna Nowak")).toBeDefined();
    expect(
      screen.getByRole("button", { name: "ID: ALG-PACK-1" }),
    ).toBeDefined();
    expect(screen.getByText("WAW22M")).toBeDefined();
    expect(
      screen.getByRole("checkbox", { name: /Mechanical Keyboard/i }),
    ).toBeDefined();
    expect(screen.getByText("SKU: KB-01")).toBeDefined();
    expect(screen.getByText("EAN: 5900000000011")).toBeDefined();
    expect(screen.getByText("Qty: 2")).toBeDefined();
    expect(screen.getByText("1 item, 2 units")).toBeDefined();

    const markPackedBtn = screen.getByRole("button", {
      name: /mark order as packed/i,
    }) as HTMLButtonElement;
    expect(markPackedBtn.disabled).toBe(true);
    const field = screen.getByRole("textbox", { name: /scan ean/i });
    function scan(code: string) {
      fireEvent.change(field, { target: { value: code } });
      fireEvent.submit(field);
    }
    scan("wrong");
    expect(screen.getByRole("alert").textContent).toMatch(/not found/i);
    scan("5900000000011");
    expect(screen.getByText("1 of 2 units")).toBeDefined();
    expect(markPackedBtn.disabled).toBe(true);
    scan("KB-01");
    expect(markPackedBtn.disabled).toBe(false);
    scan("KB-01");
    expect(screen.getByRole("alert").textContent).toMatch(/already/i);

    fireEvent.click(markPackedBtn);
    expect(onMarkAsPacked).toHaveBeenCalledTimes(1);
  });

  it("renders ProblemAlert when marking packed fails and hides action when already PACKED", () => {
    const error = new ApiProblemError({
      type: "urn:problem-type:conflict",
      title: "Conflict",
      status: 409,
      detail: "Order status changed concurrently.",
      correlationId: "corr-pack-409",
    });

    const { rerender } = render(
      <PackingWorkspace
        detail={makeDetail(OrderStatus.PAID)}
        isMarkingPacked={false}
        markPackedError={error}
        onMarkAsPacked={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(screen.getByRole("alert").textContent).toContain(
      "Order status changed concurrently.",
    );
    expect(screen.getByText(/corr-pack-409/i)).toBeDefined();

    rerender(
      <PackingWorkspace
        detail={makeDetail(OrderStatus.PACKED)}
        isMarkingPacked={false}
        markPackedError={null}
        onMarkAsPacked={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /mark order as packed/i }),
    ).toBeNull();
    expect(
      screen.getByText(/order is packed and ready for courier shipment/i),
    ).toBeDefined();
  });

  it("renders Polish ICU plural forms for line item and unit counts", () => {
    const base = makeDetail(OrderStatus.PAID);
    const { rerender } = render(
      <PackingWorkspace
        detail={base}
        isMarkingPacked={false}
        markPackedError={null}
        onMarkAsPacked={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "pl" }) },
    );

    expect(screen.getByText("1 pozycja, 2 sztuki")).toBeDefined();

    const firstItem = base.items[0];
    if (!firstItem) {
      throw new Error("Expected line item.");
    }

    rerender(
      <PackingWorkspace
        detail={{
          ...base,
          items: [
            firstItem,
            {
              ...firstItem,
              id: "item-2",
              sku: "MS-02",
              quantity: 3,
            },
          ],
        }}
        isMarkingPacked={false}
        markPackedError={null}
        onMarkAsPacked={vi.fn()}
      />,
    );

    expect(screen.getByText("2 pozycje, 5 sztuk")).toBeDefined();
  });
});
