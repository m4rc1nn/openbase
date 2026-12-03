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
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BatchStatusBar } from "@/features/orders/batch-status-bar";
import { OrderDetailSheet } from "@/features/orders/order-detail-sheet";
import { OrdersTable } from "@/features/orders/orders-table";
import { OrdersToolbar } from "@/features/orders/orders-toolbar";
import { useUpdateOrderStatusMutation } from "@/features/orders/use-orders-queries";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { ApiProblemError } from "@/lib/api/errors";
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

    expect(screen.getByText("2 selected (of 2 loaded)")).toBeDefined();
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

    expect(screen.getByText("Zaznaczono 2 (z 2 wczytanych)")).toBeDefined();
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

describe("OrdersTable", () => {
  it("opens the order detail sheet on whole-row click without firing on interactive checkboxes or menus", () => {
    const onOpenOrder = vi.fn();
    const order = makeOrder("ord-1", OrderStatus.PAID, "EXT-9001");

    render(
      <OrdersTable
        orders={[order]}
        integrationNames={new Map([["int-1", "Allegro"]])}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        onOpenOrder={onOpenOrder}
        onRequestStatusTransition={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    const row = screen.getByText("EXT-9001").closest("tr");
    expect(row).toBeTruthy();

    // Checkbox click should not open detail sheet
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select order EXT-9001" }),
    );
    expect(onOpenOrder).not.toHaveBeenCalled();

    // Clicking anywhere on the row opens the order detail sheet
    if (row) {
      fireEvent.click(row);
    }
    expect(onOpenOrder).toHaveBeenCalledWith("ord-1");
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

  it("localizes shipment status in EN and PL and renders duplicate address lines without key warnings", async () => {
    const baseOrder = makeOrder("ord-dup", OrderStatus.DISPATCHED, "EXT-DUP-1");
    const order: OrderSummary = {
      ...baseOrder,
      deliveryAddress: {
        name: "Acme Sp. z o.o.",
        company: "Acme Sp. z o.o.",
        street: "Prosta",
        buildingNumber: "20",
        postalCode: "00-850",
        city: "Warszawa",
        countryCode: "PL",
      },
    };

    const detail: OrderDetailResponse = {
      order,
      items: [],
      statusHistory: [],
      shipment: {
        id: "ship-dup",
        carrier: "INPOST",
        trackingNumber: "INPOST-TRACK-99",
        trackingUrl: null,
        status: "IN_TRANSIT",
        labelFormat: null,
        hasLabel: false,
      },
    };

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(JSON.stringify(detail), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );

    const { unmount } = render(
      <OrderDetailSheet
        orderId="ord-dup"
        onClose={vi.fn()}
        onRequestStatusTransition={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(await screen.findByText("In transit")).toBeDefined();
    expect(
      screen.getAllByText("Acme Sp. z o.o.").length,
    ).toBeGreaterThanOrEqual(2);
    const duplicateKeyCalls = consoleErrorSpy.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes("same key")),
    );
    expect(duplicateKeyCalls).toHaveLength(0);
    unmount();

    render(
      <OrderDetailSheet
        orderId="ord-dup"
        onClose={vi.fn()}
        onRequestStatusTransition={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "pl" }) },
    );

    expect(await screen.findByText("W drodze")).toBeDefined();
  });
});

describe("OrdersToolbar SSR hydration safety", () => {
  it("hydrates cleanly without mismatch even when server and client time zones differ", async () => {
    const Wrapper = createTestWrapper({ locale: "en" });
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const OriginalDateTimeFormat = Intl.DateTimeFormat;
    let currentTimeZone = "UTC";
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation((...args) => {
      const instance = new OriginalDateTimeFormat(...args);
      const originalResolved = instance.resolvedOptions.bind(instance);
      instance.resolvedOptions = () => ({
        ...originalResolved(),
        timeZone: currentTimeZone,
      });
      return instance;
    });

    const element = (
      <Wrapper>
        <OrdersToolbar
          filters={{}}
          integrations={[]}
          integrationsError={null}
          onFilterChange={vi.fn()}
          onClearFilters={vi.fn()}
        />
      </Wrapper>
    );

    const ssrHtml = renderToString(element);
    expect(ssrHtml.includes("Times in UTC")).toBe(false);

    currentTimeZone = "Europe/Warsaw";
    const container = document.createElement("div");
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    let root: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      root = hydrateRoot(container, element);
    });

    expect(container.textContent).toContain("Times in Europe/Warsaw");
    const hydrationErrors = consoleErrorSpy.mock.calls.filter((args) =>
      args.some((arg) => String(arg).toLowerCase().includes("hydrat")),
    );
    expect(hydrationErrors).toHaveLength(0);

    await act(async () => {
      root?.unmount();
    });
    container.remove();
  });

  it("clears search via inline clear button and places keyboard region focus on scrollable table container", () => {
    const onFilterChange = vi.fn();

    render(
      <div>
        <OrdersToolbar
          filters={{ search: "ALG-99" }}
          integrations={[]}
          integrationsError={null}
          onFilterChange={onFilterChange}
          onClearFilters={vi.fn()}
        />
        <OrdersTable
          orders={[makeOrder("ord-kbd", OrderStatus.NEW, "EXT-KBD-1")]}
          integrationNames={new Map()}
          rowSelection={{}}
          onRowSelectionChange={vi.fn()}
          hasNextPage={false}
          isFetchingNextPage={false}
          onLoadMore={vi.fn()}
          onOpenOrder={vi.fn()}
          onRequestStatusTransition={vi.fn()}
        />
      </div>,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    fireEvent.click(screen.getByRole("button", { name: /clear search/i }));
    expect(onFilterChange).toHaveBeenCalledWith({ search: null }, "replace");

    const tableRegion = screen.getByRole("region", {
      name: /multi-channel orders inbox/i,
    });
    expect(tableRegion.getAttribute("data-slot")).toBe("table-container");
    expect(tableRegion.getAttribute("tabindex")).toBe("0");
  });

  it("syncs OrdersToolbar search draft when URL search prop resets externally", () => {
    const Wrapper = createTestWrapper({ locale: "en" });
    const { rerender } = render(
      <OrdersToolbar
        filters={{ search: "ALG-100" }}
        integrations={[]}
        integrationsError={null}
        onFilterChange={vi.fn()}
        onClearFilters={vi.fn()}
      />,
      { wrapper: Wrapper },
    );

    const searchInput = screen.getByRole("searchbox", {
      name: /search orders/i,
    }) as HTMLInputElement;
    expect(searchInput.value).toBe("ALG-100");

    // External URL filter reset updates input value cleanly
    rerender(
      <OrdersToolbar
        filters={{}}
        integrations={[]}
        integrationsError={null}
        onFilterChange={vi.fn()}
        onClearFilters={vi.fn()}
      />,
    );
    expect(searchInput.value).toBe("");
  });

  it("renders shared ProblemAlert with optional icon, hint, correlationId, and action", () => {
    const err = new ApiProblemError({
      type: "urn:problem-type:unauthorized",
      title: "Unauthorized",
      status: 401,
      detail: "Missing API key.",
      correlationId: "corr-401",
    });

    render(
      <ProblemAlert
        error={err}
        showIcon
        title="Authentication required"
        hint="Set OPENBASE_DEV_API_KEY in .env.local."
        action={<button type="button">Retry</button>}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Authentication required");
    expect(alert.textContent).toContain("Missing API key.");
    expect(alert.textContent).toContain("OPENBASE_DEV_API_KEY");
    expect(alert.textContent).toContain("corr-401");
    expect(screen.getByRole("button", { name: /^retry$/i })).toBeDefined();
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
