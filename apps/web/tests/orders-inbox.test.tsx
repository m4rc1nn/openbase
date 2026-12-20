import {
  MAX_BATCH_ORDER_STATUS_UPDATE,
  OrderStatus,
  OrderStatusGroup,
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
import { OrderDetailWorkspace } from "@/features/orders/order-detail-workspace";
import { OrderExpandedRow } from "@/features/orders/order-expanded-row";
import { OrderSafetyBanners } from "@/components/orders/order-safety-banners";
import { OrdersBlockList } from "@/features/orders/orders-block-list";
import { OrdersTable } from "@/features/orders/orders-table";
import { OrdersToolbar } from "@/features/orders/orders-toolbar";
import { StatusTransitionDialog } from "@/features/orders/status-transition-dialog";
import { useUpdateOrderStatusMutation } from "@/features/orders/use-orders-queries";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { ApiProblemError } from "@/lib/api/errors";
import { queryKeys } from "@/lib/query-keys";
import { createTestWrapper } from "./test-utils";

const mockRouterReplace = vi.fn();
let mockSearchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: (...args: unknown[]) => mockRouterReplace(...args),
  }),
  usePathname: () => "/orders/ord-1",
  useSearchParams: () => mockSearchParams,
}));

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
    itemsCount: 2,
    totalUnits: 3,
    metadata: {},
    externalCreatedAt: null,
    createdAt: "2026-11-26T12:00:00.000Z",
    updatedAt: "2026-11-26T12:00:00.000Z",
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  mockRouterReplace.mockReset();
  mockSearchParams = new URLSearchParams();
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
    // Destructive CANCELLED is moved inside the Operations menu (not a direct primary button)
    expect(
      screen.queryByRole("button", { name: /mark cancelled/i }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /operations/i }));
    const cancelMenuItem = screen.getByRole("menuitem", {
      name: /mark cancelled/i,
    });
    fireEvent.click(cancelMenuItem);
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
    expect(screen.getByRole("button", { name: /operacje/i })).toBeDefined();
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
  it("toggles single-row inline expansion on whole-row click without firing on checkboxes or row actions", () => {
    const onToggleExpand = vi.fn();
    const onRequestStatusTransition = vi.fn();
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
        expandedOrderId={null}
        onToggleExpand={onToggleExpand}
        renderExpandedRow={(o) => <div>Expanded {o.externalOrderId}</div>}
        onRequestStatusTransition={onRequestStatusTransition}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    const row = screen.getAllByText("EXT-9001")[0]?.closest("tr") ?? null;
    expect(row).toBeTruthy();
    // Quantity > 1 is highlighted with a clear pieces badge
    expect(screen.getByText("3 pcs")).toBeDefined();

    // Explicit Details link navigates to /orders/[id]
    const detailsLink = screen.getByRole("link", {
      name: /open details for order ext-9001/i,
    });
    expect(detailsLink.getAttribute("href")).toBe("/orders/ord-1");

    // Blind icon-only forward status transition button is removed from row actions;
    // explicit Pack link is always visible with text
    expect(screen.queryByRole("button", { name: /mark packed/i })).toBeNull();
    expect(screen.getByRole("link", { name: /^pack$/i })).toBeDefined();
    expect(onToggleExpand).not.toHaveBeenCalled();

    // Checkbox click should not toggle inline expansion
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select order EXT-9001" }),
    );
    expect(onToggleExpand).not.toHaveBeenCalled();

    // Clicking anywhere on the row toggles inline expansion
    if (row) {
      fireEvent.click(row);
    }
    expect(onToggleExpand).toHaveBeenCalledWith("ord-1");

    // Overflow menu separates destructive status transitions from standard ones
    fireEvent.click(
      screen.getByRole("button", { name: /actions for order ext-9001/i }),
    );
    expect(screen.getByRole("separator")).toBeDefined();
    expect(screen.getByRole("menuitem", { name: /cancelled/i })).toBeDefined();
  });

  it("renders orders in newest-first API order using effective creation timestamp display", () => {
    const newerOrder: OrderSummary = {
      ...makeOrder("ord-newer", OrderStatus.PAID, "EXT-NEWER"),
      externalCreatedAt: "2026-12-04T15:00:00.000Z",
      createdAt: "2026-12-05T01:00:00.000Z",
    };
    const fallbackOrder: OrderSummary = {
      ...makeOrder("ord-fallback", OrderStatus.PAID, "EXT-FALLBACK"),
      externalCreatedAt: null,
      createdAt: "2026-12-03T12:00:00.000Z",
    };
    const olderOrder: OrderSummary = {
      ...makeOrder("ord-older", OrderStatus.PAID, "EXT-OLDER"),
      externalCreatedAt: "2026-11-20T08:00:00.000Z",
      createdAt: "2026-12-05T02:00:00.000Z",
    };

    const { container } = render(
      <OrdersTable
        orders={[newerOrder, fallbackOrder, olderOrder]}
        integrationNames={new Map([["int-1", "Allegro"]])}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        expandedOrderId={null}
        onToggleExpand={vi.fn()}
        onRequestStatusTransition={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    const bodyRows = Array.from(container.querySelectorAll("tbody tr"));
    expect(bodyRows).toHaveLength(3);
    expect(bodyRows[0]?.textContent).toContain("EXT-NEWER");
    expect(bodyRows[1]?.textContent).toContain("EXT-FALLBACK");
    expect(bodyRows[2]?.textContent).toContain("EXT-OLDER");
  });
});

describe("OrderExpandedRow", () => {
  it("lazy-loads details, switches Items / Shipping / History tabs, and uses reliable variant links with SKU search fallback", async () => {
    const order = makeOrder("ord-1", OrderStatus.DISPATCHED, "EXT-9001");
    const detail: OrderDetailResponse = {
      order,
      items: [
        {
          id: "item-1",
          orderId: order.id,
          productId: "prod-1",
          variantId: "var-1",
          sku: "SKU-LINKED",
          ean: "5901234567890",
          name: "Mechanical Keyboard",
          quantity: 2,
          unitPriceGross: "74.95",
          vatRate: "23",
          metadata: {},
          createdAt: "2026-11-26T12:00:00.000Z",
        },
        {
          id: "item-2",
          orderId: order.id,
          productId: null,
          variantId: null,
          sku: "SKU-FALLBACK",
          ean: null,
          name: "Desk Mat",
          quantity: 1,
          unitPriceGross: "49.90",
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

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(detail), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    render(<OrderExpandedRow order={order} />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(await screen.findByText("Mechanical Keyboard")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "SKU-LINKED" }).getAttribute("href"),
    ).toBe("/products/prod-1?variantId=var-1");
    expect(
      screen.getByRole("link", { name: "SKU-FALLBACK" }).getAttribute("href"),
    ).toBe("/products?search=SKU-FALLBACK");

    // Switch to Shipping & Customer tab (keyboard-accessible tabs)
    fireEvent.click(screen.getByRole("tab", { name: /shipping & customer/i }));
    const printLinks = screen.getAllByRole("link", {
      name: /open to print \(100x150 mm\)/i,
    });
    expect(printLinks.length).toBeGreaterThanOrEqual(1);
    expect(printLinks[0]?.getAttribute("href")).toBe(
      "/api/proxy/v1/shipments/ord-1/label?disposition=inline",
    );
    const downloadLinks = screen.getAllByRole("link", {
      name: /download pdf/i,
    });
    expect(downloadLinks.length).toBeGreaterThanOrEqual(1);
    expect(downloadLinks[0]?.getAttribute("href")).toBe(
      "/api/proxy/v1/shipments/ord-1/label?disposition=attachment",
    );

    // Switch to History tab
    fireEvent.click(screen.getByRole("tab", { name: /history \(1\)/i }));
    expect(screen.getByText(/handed to courier/i)).toBeDefined();
  });
});

describe("Orders list 50-year-old acceptance (task tabs and essential signals)", () => {
  it("shows task tabs with counts, switches via statusGroup, and has no duplicate status dropdown", () => {
    const onFilterChange = vi.fn();
    render(
      <OrdersToolbar
        filters={{ statusGroup: OrderStatusGroup.TO_SHIP }}
        counts={{
          all: 20,
          toShip: 12,
          unpaid: 3,
          dispatched: 4,
          delivered: 0,
          cancelledReturned: 1,
        }}
        integrations={[]}
        integrationsError={null}
        onFilterChange={onFilterChange}
        onClearFilters={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "pl" }) },
    );

    const toShip = screen.getByRole("button", { name: /do wysłania/i });
    expect(toShip.getAttribute("aria-pressed")).toBe("true");
    expect(toShip.textContent).toContain("12");
    expect(
      screen.getByRole("button", { name: /nieopłacone/i }).textContent,
    ).toContain("3");

    fireEvent.click(screen.getByRole("button", { name: /^wysłane/i }));
    expect(onFilterChange).toHaveBeenCalledWith(
      { status: null, statusGroup: OrderStatusGroup.DISPATCHED },
      "push",
    );

    // Duplicate order-status dropdown was removed in favour of the task tabs
    expect(
      screen.queryByRole("combobox", { name: /status zamówienia/i }),
    ).toBeNull();
    // Visible, labelled date controls
    expect(screen.getByLabelText(/^od$/i)).toBeDefined();
    expect(screen.getByLabelText(/^do$/i)).toBeDefined();
  });

  it("renders product preview, quantity highlight, invoice, buyer message, COD, and dispatch deadline in the row", () => {
    const order: OrderSummary = {
      ...makeOrder("ord-sig", OrderStatus.PAID, "EXT-SIG-1"),
      paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
      primaryItem: {
        name: "Kubek termiczny",
        sku: "SKU-KUBEK",
        quantity: 2,
        imageUrl: null,
      },
      buyerLogin: "anna_allegro",
      deliveryMethod: "Allegro Kurier DPD pobranie",
      hasInvoiceRequest: true,
      hasBuyerMessage: true,
      buyerMessage: "Proszę o szybką wysyłkę",
      dispatchDeadline: "2099-12-06T15:00:00.000Z",
      metadata: {
        allegroTotalToPayAmount: "149.90",
        allegroTotalToPayCurrency: "PLN",
        allegroDeliveryCostAmount: "10.00",
        allegroDeliveryCostCurrency: "PLN",
        allegroPaidAmount: "0.00",
        allegroPaidCurrency: "PLN",
      },
    };

    render(
      <OrdersTable
        orders={[order]}
        integrationNames={new Map([["int-1", "Allegro"]])}
        rowSelection={{}}
        onRowSelectionChange={vi.fn()}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        expandedOrderId={null}
        onToggleExpand={vi.fn()}
        onRequestStatusTransition={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "pl" }) },
    );

    expect(screen.getByText("Kubek termiczny")).toBeDefined();
    expect(screen.getByText("3 szt.")).toBeDefined();
    expect(screen.getByText("@anna_allegro")).toBeDefined();
    expect(screen.getByText("Faktura VAT")).toBeDefined();
    expect(screen.getByText("Wiadomość")).toBeDefined();
    expect(screen.getByText("Allegro Kurier DPD pobranie")).toBeDefined();
    expect(screen.getByText(/wysyłka do:/i)).toBeDefined();
    expect(screen.getByRole("link", { name: /^pakuj$/i })).toBeDefined();
  });
});

describe("OrderDetailWorkspace", () => {
  it("renders all sections on one page, preserves list filters on Back, and gates the label link", async () => {
    const order = makeOrder("ord-1", OrderStatus.DISPATCHED, "EXT-9001");
    const detailWithLabel: OrderDetailResponse = {
      order,
      items: [
        {
          id: "item-1",
          orderId: order.id,
          productId: "prod-1",
          variantId: "var-1",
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

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/integrations")) {
          return new Response(JSON.stringify({ data: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify(detailWithLabel), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      });

    render(<OrderDetailWorkspace orderId="ord-1" />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    const printLinks = await screen.findAllByRole("link", {
      name: /open to print \(100x150 mm\)/i,
    });
    expect(printLinks.length).toBeGreaterThanOrEqual(1);
    expect(printLinks[0]?.getAttribute("href")).toBe(
      "/api/proxy/v1/shipments/ord-1/label?disposition=inline",
    );
    const downloadLinks = await screen.findAllByRole("link", {
      name: /download pdf \(pdf\)/i,
    });
    expect(downloadLinks.length).toBeGreaterThanOrEqual(1);
    expect(downloadLinks[0]?.getAttribute("href")).toBe(
      "/api/proxy/v1/shipments/ord-1/label?disposition=attachment",
    );
    expect(screen.getByText("Mechanical Keyboard")).toBeDefined();
    expect(screen.getByText(/handed to courier/i)).toBeDefined();

    // Full items, delivery/invoice, and history sections are always visible (no hidden tabs)
    expect(screen.queryByRole("tab")).toBeNull();
    expect(
      screen.getByRole("heading", { name: /order items \(1\)/i }),
    ).toBeDefined();
    expect(
      screen.getByRole("heading", { name: /customer, delivery address/i }),
    ).toBeDefined();
    expect(
      screen.getByRole("heading", { name: /status history \(1\)/i }),
    ).toBeDefined();

    // Back link returns to the exact filtered list the operator came from
    const backLink = screen.getByRole("link", { name: /back to orders/i });
    expect(backLink.getAttribute("href")).toBe("/orders");

    // Verify no label link when hasLabel is false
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
    mockSearchParams = new URLSearchParams(
      "returnTo=%2Forders%3FstatusGroup%3DTO_SHIP",
    );
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/integrations")) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(detailWithoutLabel), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    render(<OrderDetailWorkspace orderId="ord-2" />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(await screen.findByText(/label not available/i)).toBeDefined();
    expect(
      screen
        .getAllByRole("link", { name: /back to orders/i })
        .some(
          (link) => link.getAttribute("href") === "/orders?statusGroup=TO_SHIP",
        ),
    ).toBe(true);
    expect(
      screen
        .getAllByRole("link", { name: /back to orders/i })
        .some(
          (link) => link.getAttribute("href") === "/orders?statusGroup=TO_SHIP",
        ),
    ).toBe(true);
  });

  it("localizes shipment status in EN and PL and renders duplicate address lines without key warnings", async () => {
    mockSearchParams = new URLSearchParams();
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
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/integrations")) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify(detail), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const { unmount } = render(<OrderDetailWorkspace orderId="ord-dup" />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(await screen.findByText("In transit")).toBeDefined();
    expect(
      screen.getAllByText("Acme Sp. z o.o.").length,
    ).toBeGreaterThanOrEqual(2);
    const duplicateKeyCalls = consoleErrorSpy.mock.calls.filter((args) =>
      args.some((arg) => String(arg).includes("same key")),
    );
    expect(duplicateKeyCalls).toHaveLength(0);
    unmount();

    render(<OrderDetailWorkspace orderId="ord-dup" />, {
      wrapper: createTestWrapper({ locale: "pl" }),
    });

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
    expect(ssrHtml.includes("Local time: UTC")).toBe(false);

    currentTimeZone = "Europe/Warsaw";
    const container = document.createElement("div");
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    let root: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      root = hydrateRoot(container, element);
    });

    expect(container.textContent).toContain("Local time: Europe/Warsaw");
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
          expandedOrderId={null}
          onToggleExpand={vi.fn()}
          onRequestStatusTransition={vi.fn()}
        />
      </div>,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    fireEvent.click(screen.getByRole("button", { name: /clear search/i }));
    expect(onFilterChange).toHaveBeenCalledWith({ search: null }, "replace");

    const tableRegion = screen.getByRole("region", {
      name: /orders list/i,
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
        hint="Sign in again to continue."
        action={<button type="button">Retry</button>}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Authentication required");
    expect(alert.textContent).toContain("Missing API key.");
    expect(alert.textContent).toContain("Sign in again to continue.");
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

describe("Stage 1 UI safety guards", () => {
  it("renders marketplace cancellation conflict, compensation failure, and COD banners", () => {
    const conflictOrder: OrderSummary = {
      ...makeOrder("ord-conflict", OrderStatus.PACKED, "ALG-CONF-1"),
      paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
      metadata: {
        marketplaceConflict: {
          type: "MARKETPLACE_CANCELLATION_CONFLICT",
          existingStatus: "PACKED",
          incomingStatus: "CANCELLED",
          detectedAt: "2026-12-05T10:00:00.000Z",
        },
        compensationFailure: {
          shipmentId: "ship-orphan-9",
          error: "Carrier cancel timeout",
          occurredAt: "2026-12-05T10:02:00.000Z",
        },
        allegroTotalToPayAmount: "149.90",
        allegroTotalToPayCurrency: "PLN",
        allegroPaidAmount: "20.00",
        allegroPaidCurrency: "PLN",
      },
    };

    render(<OrderSafetyBanners order={conflictOrder} />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    expect(
      screen.getByText(/buyer cancelled this order on the marketplace/i),
    ).toBeDefined();
    expect(
      screen.getByText(/manual courier shipment check required/i),
    ).toBeDefined();
    expect(screen.getByText(/cash on delivery \(cod\)/i)).toBeDefined();
  });

  it("requires explicit acknowledgment before manually dispatching an order without a shipment", () => {
    const onConfirm = vi.fn();
    const unpackedShipmentOrder = makeOrder(
      "ord-noship",
      OrderStatus.PACKED,
      "ALG-NOSHIP-1",
    );

    render(
      <StatusTransitionDialog
        open={true}
        onOpenChange={vi.fn()}
        targetStatus={OrderStatus.DISPATCHED}
        orderCount={1}
        orderLabel="ALG-NOSHIP-1"
        targetOrders={[unpackedShipmentOrder]}
        isPending={false}
        error={null}
        onConfirm={onConfirm}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    const confirmBtn = screen.getByRole("button", {
      name: /confirm dispatched/i,
    });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen
        .getByRole("link", { name: /go to create label/i })
        .getAttribute("href"),
    ).toBe("/packing?orderId=ord-noship");

    fireEvent.click(
      screen.getByText(/i confirm the parcel was handed over to the carrier/i),
    );
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("explicitly informs operator that RETURNED does not automatically restore stock", () => {
    render(
      <StatusTransitionDialog
        open={true}
        onOpenChange={vi.fn()}
        targetStatus={OrderStatus.RETURNED}
        orderCount={1}
        orderLabel="ALG-RET-1"
        targetOrders={[
          makeOrder("ord-ret", OrderStatus.DISPATCHED, "ALG-RET-1"),
        ]}
        isPending={false}
        error={null}
        onConfirm={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(
      screen.getByText(/inventory stock will not be restored automatically/i),
    ).toBeDefined();
  });
});

describe("OrdersBlockList and view toggle", () => {
  it("renders all items from itemsPreview inline, shows alerts, toggles selection, and expands details", () => {
    const onRowSelectionChange = vi.fn();
    const onToggleExpand = vi.fn();
    const order: OrderSummary = {
      ...makeOrder(
        "ord-block-1",
        OrderStatus.PAID,
        "0d90da50-f3f5-11f1-b824-356a0a55628e",
      ),
      customerName: "Anna Kowalska",
      itemsCount: 3,
      totalUnits: 4,
      buyerLogin: "anna_k92",
      deliveryMethod: "Allegro One Box",
      hasInvoiceRequest: true,
      hasBuyerMessage: true,
      buyerMessage: "Please pack as a gift.",
      dispatchDeadline: "2026-12-25T15:00:00.000Z",
      primaryItem: {
        name: "Chocolate Cream 300g",
        sku: "CREAM-300",
        quantity: 2,
        imageUrl: null,
      },
      itemsPreview: [
        {
          name: "Chocolate Cream 300g",
          sku: "CREAM-300",
          quantity: 2,
          imageUrl: null,
        },
        {
          name: "Vegan Bar 100g",
          sku: "VEG-100",
          quantity: 1,
          imageUrl: null,
        },
        {
          name: "Gift Mug Set",
          sku: "SET-MUG",
          quantity: 1,
          imageUrl: null,
        },
      ],
      metadata: {
        allegroTotalToPayAmount: "149.90",
        allegroTotalToPayCurrency: "PLN",
        allegroPaidAmount: "0.00",
        allegroPaidCurrency: "PLN",
      },
    };

    const { rerender } = render(
      <OrdersBlockList
        orders={[order]}
        integrationNames={new Map([["int-1", "Allegro PL"]])}
        rowSelection={{}}
        onRowSelectionChange={onRowSelectionChange}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        expandedOrderId={null}
        onToggleExpand={onToggleExpand}
        renderExpandedRow={(o) => <div>Drawer for {o.externalOrderId}</div>}
        onRequestStatusTransition={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(screen.getByText("Anna Kowalska")).toBeDefined();
    expect(screen.getByText("@anna_k92")).toBeDefined();
    const orderRef = screen.getByText("Ref: 0d90da50…");
    expect(orderRef.getAttribute("title")).toBe(
      "0d90da50-f3f5-11f1-b824-356a0a55628e",
    );
    expect(screen.getByText("Address & notes")).toBeDefined();
    expect(screen.getByText("Chocolate Cream 300g")).toBeDefined();
    expect(screen.getByText("Vegan Bar 100g")).toBeDefined();
    expect(screen.getByText("Gift Mug Set")).toBeDefined();
    expect(screen.getByText("2x")).toBeDefined();
    expect(screen.getByText("VAT Invoice")).toBeDefined();
    expect(screen.getByText(/please pack as a gift/i)).toBeDefined();
    expect(screen.getByText("No shipment yet")).toBeDefined();
    expect(screen.getByText("Allegro One Box")).toBeDefined();

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select all loaded orders" }),
    );
    expect(onRowSelectionChange).toHaveBeenCalledWith({ "ord-block-1": true });

    fireEvent.click(
      screen.getByRole("button", { name: /show items, shipping & history/i }),
    );
    expect(onToggleExpand).toHaveBeenCalledWith("ord-block-1");
    expect(
      screen.queryByText("Drawer for 0d90da50-f3f5-11f1-b824-356a0a55628e"),
    ).toBeNull();

    rerender(
      <OrdersBlockList
        orders={[order]}
        integrationNames={new Map([["int-1", "Allegro PL"]])}
        rowSelection={{ "ord-block-1": true }}
        onRowSelectionChange={onRowSelectionChange}
        hasNextPage={false}
        isFetchingNextPage={false}
        onLoadMore={vi.fn()}
        expandedOrderId="ord-block-1"
        onToggleExpand={onToggleExpand}
        renderExpandedRow={(o) => <div>Drawer for {o.externalOrderId}</div>}
        onRequestStatusTransition={vi.fn()}
      />,
    );

    expect(
      screen.getByText("Drawer for 0d90da50-f3f5-11f1-b824-356a0a55628e"),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: /hide details/i })).toBeDefined();
  });

  it("renders Table / Blocks view toggle in OrdersToolbar and emits changes", () => {
    const onViewModeChange = vi.fn();

    render(
      <OrdersToolbar
        filters={{
          statusGroup: OrderStatusGroup.TO_SHIP,
        }}
        integrations={[]}
        integrationsError={null}
        viewMode="blocks"
        onViewModeChange={onViewModeChange}
        onFilterChange={vi.fn()}
        onClearFilters={vi.fn()}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    const blocksBtn = screen.getByRole("button", { name: /^blocks$/i });
    const tableBtn = screen.getByRole("button", { name: /^table$/i });
    expect(blocksBtn.getAttribute("aria-pressed")).toBe("true");
    expect(tableBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(tableBtn);
    expect(onViewModeChange).toHaveBeenCalledWith("table");
  });
});
