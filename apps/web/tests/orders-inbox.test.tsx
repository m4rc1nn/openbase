import {
  MAX_BATCH_ORDER_STATUS_UPDATE,
  OrderStatus,
  PROBLEM_TYPES,
  PaymentStatus,
  type ListOrdersResponse,
  type OrderDetailResponse,
  type OrderSummary,
} from "@openbase/contracts";
import { QueryClient, type InfiniteData } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BatchStatusBar } from "@/features/orders/batch-status-bar";
import { OrderDetailSheet } from "@/features/orders/order-detail-sheet";
import { useUpdateOrderStatusMutation } from "@/features/orders/use-orders-queries";
import { queryKeys } from "@/lib/query-keys";
import { createTestWrapper } from "./test-utils";

function makeOrder(
  id: string,
  status: OrderStatus,
  externalOrderId = `EXT-${id}`,
): OrderSummary {
  return {
    id,
    accountId: "acc-1",
    integrationId: "int-1",
    externalOrderId,
    status,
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
    pickupPointId: "WAW01M",
    totalGross: "149.90",
    currency: "PLN",
    metadata: {},
    externalCreatedAt: null,
    createdAt: "2026-11-26T12:00:00.000Z",
    updatedAt: "2026-11-26T12:00:00.000Z",
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("BatchStatusBar", () => {
  it("shows only intersected transitions for mixed selections and disables when none exist", () => {
    const onSelect = vi.fn();
    const wrapper = createTestWrapper({ locale: "en" });
    const { rerender } = render(
      <BatchStatusBar
        selectedOrders={[
          makeOrder("1", OrderStatus.NEW),
          makeOrder("2", OrderStatus.PAID),
        ]}
        isPending={false}
        onSelectTransition={onSelect}
        onClearSelection={vi.fn()}
      />,
      { wrapper },
    );

    expect(screen.getByText("2 orders selected")).toBeDefined();
    expect(screen.queryByRole("button", { name: /mark paid/i })).toBeNull();
    const cancelBtn = screen.getByRole("button", { name: /mark cancelled/i });
    fireEvent.click(cancelBtn);
    expect(onSelect).toHaveBeenCalledWith(OrderStatus.CANCELLED);

    rerender(
      <BatchStatusBar
        selectedOrders={[
          makeOrder("1", OrderStatus.NEW),
          makeOrder("2", OrderStatus.DISPATCHED),
        ]}
        isPending={false}
        onSelectTransition={onSelect}
        onClearSelection={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/no common status transition available/i),
    ).toBeDefined();
  });

  it("renders Polish ICU plural forms when locale is pl", () => {
    render(
      <BatchStatusBar
        selectedOrders={[
          makeOrder("1", OrderStatus.NEW),
          makeOrder("2", OrderStatus.PAID),
        ]}
        isPending={false}
        onSelectTransition={vi.fn()}
        onClearSelection={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "pl" }) },
    );

    expect(screen.getByText("Zaznaczono 2 zamówienia")).toBeDefined();
    expect(
      screen.getByRole("button", { name: /oznacz jako anulowane/i }),
    ).toBeDefined();
  });

  it("enforces the backend maximum batch size in the UI", () => {
    const tooMany = Array.from(
      { length: MAX_BATCH_ORDER_STATUS_UPDATE + 1 },
      (_, idx) => makeOrder(String(idx), OrderStatus.NEW),
    );

    render(
      <BatchStatusBar
        selectedOrders={tooMany}
        isPending={false}
        onSelectTransition={vi.fn()}
        onClearSelection={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(
      screen.getByText(/batch updates are limited to 100 orders/i),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: /mark paid/i })).toBeNull();
  });
});

describe("OrderDetailSheet", () => {
  it("shows shipment label download link only when shipment.hasLabel is true", async () => {
    const order = makeOrder("ord-1", OrderStatus.DISPATCHED, "EXT-9001");
    const detailWithLabel: OrderDetailResponse = {
      order,
      items: [
        {
          id: "item-1",
          orderId: order.id,
          sku: "SKU-100",
          ean: "5901234567890",
          name: "Mechanical Keyboard",
          quantity: 2,
          unitPriceGross: "74.95",
          vatRate: "23",
          metadata: {},
          createdAt: "2026-11-26T12:00:00.000Z",
        },
      ],
      statusHistory: [
        {
          id: "hist-1",
          orderId: order.id,
          accountId: order.accountId,
          previousStatus: OrderStatus.PACKED,
          newStatus: OrderStatus.DISPATCHED,
          actorId: "operator-1",
          actorType: "USER",
          reason: "Handed to courier",
          correlationId: "corr-123",
          createdAt: "2026-11-26T12:30:00.000Z",
        },
      ],
      shipment: {
        id: "ship-1",
        carrier: "INPOST",
        trackingNumber: "INPOST-TRACK-1",
        trackingUrl: null,
        status: "CREATED",
        labelFormat: "PDF",
        hasLabel: true,
      },
    };

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(detailWithLabel), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { rerender } = render(
      <OrderDetailSheet
        orderId="ord-1"
        onClose={vi.fn()}
        onRequestStatusTransition={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en", queryClient }) },
    );

    const downloadLink = await screen.findByRole("link", {
      name: /download label \(pdf\)/i,
    });
    expect(downloadLink.getAttribute("href")).toBe(
      "/api/proxy/v1/shipments/ord-1/label",
    );
    expect(screen.getByText("Mechanical Keyboard")).toBeDefined();
    expect(screen.getByText(/handed to courier/i)).toBeDefined();

    const detailWithoutLabel: OrderDetailResponse = {
      ...detailWithLabel,
      order: makeOrder("ord-2", OrderStatus.DISPATCHED, "EXT-9002"),
      shipment: {
        id: "ship-2",
        carrier: "INPOST",
        trackingNumber: "INPOST-TRACK-2",
        trackingUrl: null,
        status: "CREATED",
        labelFormat: null,
        hasLabel: false,
      },
    };

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(detailWithoutLabel), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    rerender(
      <OrderDetailSheet
        orderId="ord-2"
        onClose={vi.fn()}
        onRequestStatusTransition={vi.fn()}
      />,
    );

    expect(await screen.findByText(/label not available/i)).toBeDefined();
    expect(screen.queryByRole("link", { name: /download label/i })).toBeNull();
  });
});

describe("useUpdateOrderStatusMutation optimistic rollback", () => {
  it("optimistically updates cached order status and rolls back on 422 ApiProblemError", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    const listKey = queryKeys.orders.list({});
    const initialOrder = makeOrder("ord-1", OrderStatus.NEW);
    const initialInfiniteData: InfiniteData<ListOrdersResponse> = {
      pages: [
        {
          data: [initialOrder],
          pageInfo: { nextCursor: null, hasMore: false, limit: 50 },
        },
      ],
      pageParams: [undefined],
    };
    queryClient.setQueryData(listKey, initialInfiniteData);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: PROBLEM_TYPES.UNPROCESSABLE_ENTITY,
          title: "Invalid transition",
          status: 422,
          detail: "Cannot transition order from 'NEW' to 'PACKED'.",
        }),
        {
          status: 422,
          headers: { "content-type": "application/problem+json" },
        },
      ),
    );

    const { result } = renderHook(() => useUpdateOrderStatusMutation(), {
      wrapper: createTestWrapper({ locale: "en", queryClient }),
    });

    await act(async () => {
      try {
        await result.current.mutateAsync({
          orderId: "ord-1",
          payload: { status: OrderStatus.PACKED },
        });
      } catch {
        // Expected 422 error.
      }
    });

    await waitFor(() => {
      const rolledBack =
        queryClient.getQueryData<InfiniteData<ListOrdersResponse>>(listKey);
      expect(rolledBack?.pages[0]?.data[0]?.status).toBe(OrderStatus.NEW);
    });
  });
});
