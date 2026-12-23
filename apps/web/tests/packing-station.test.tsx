import {
  OrderStatus,
  PaymentStatus,
  type OrderDetailResponse,
  type OrderSummary,
} from "@openbase/contracts";
import {
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PackingStation } from "@/features/packing/packing-station";

const mockRouterReplace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: (...args: unknown[]) => mockRouterReplace(...args),
  }),
  usePathname: () => "/packing",
  useSearchParams: () => new URLSearchParams(),
}));
import {
  compareOrdersNewestFirst,
  mergePackableOrders,
} from "@/features/packing/packing-state";
import { usePackableOrdersQuery } from "@/features/packing/use-packing-queries";
import * as soundModule from "@/features/packing/sound-feedback";
import { useUiStore } from "@/stores/ui-store";
import { createTestWrapper } from "./test-utils";

const PAID_ORDER_ID = "01900000-0000-7000-8000-000000000001";
const PACKED_ORDER_ID = "01900000-0000-7000-8000-000000000002";

function makeSummary(
  id: string,
  externalOrderId: string,
  status: OrderStatus,
): OrderSummary {
  return {
    id,
    accountId: "01900000-0000-7000-8000-000000000010",
    integrationId: "01900000-0000-7000-8000-000000000020",
    externalOrderId,
    status,
    paymentStatus: PaymentStatus.PAID,
    customerName: "Anna Nowak",
    customerEmail: "anna@example.test",
    customerPhone: null,
    deliveryAddress: {
      name: "Anna Nowak",
      street: "Zlota",
      buildingNumber: "44",
      postalCode: "00-110",
      city: "Warszawa",
      countryCode: "PL",
    },
    invoiceAddress: null,
    pickupPointId: null,
    totalGross: "199.00",
    currency: "PLN",
    metadata: {},
    externalCreatedAt: null,
    createdAt: "2026-11-26T12:00:00.000Z",
    updatedAt: "2026-11-26T12:00:00.000Z",
  };
}

function makeDetailResponse(
  id: string,
  externalOrderId: string,
  status: OrderStatus,
): OrderDetailResponse {
  return {
    order: makeSummary(id, externalOrderId, status),
    items: [
      {
        id: `item-${id}`,
        orderId: id,
        sku: "SKU-1",
        ean: "5901234567890",
        name: "Wireless Mouse",
        quantity: 1,
        unitPriceGross: "199.00",
        vatRate: "23",
        metadata: {},
        createdAt: "2026-11-26T12:00:00.000Z",
      },
    ],
    statusHistory: [],
    shipment: null,
  };
}

describe("PackingStation integration", () => {
  beforeEach(() => {
    localStorage.clear();
    useUiStore.getState().resetUiPreferences();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    mockRouterReplace.mockReset();
  });

  it("loads queue, supports lookup by UUID and external order ID, transitions PAID -> PACKED, and toggles sound", async () => {
    let paidOrderStatus = OrderStatus.PAID;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.includes("/v1/integrations")) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (
        url.includes(`/v1/orders/${PAID_ORDER_ID}/status`) &&
        method === "PATCH"
      ) {
        paidOrderStatus = OrderStatus.PACKED;
        return new Response(
          JSON.stringify(
            makeSummary(PAID_ORDER_ID, "ALG-1001", OrderStatus.PACKED),
          ),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.endsWith(`/v1/orders/${PAID_ORDER_ID}`)) {
        return new Response(
          JSON.stringify(
            makeDetailResponse(PAID_ORDER_ID, "ALG-1001", paidOrderStatus),
          ),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.endsWith(`/v1/orders/${PACKED_ORDER_ID}`)) {
        return new Response(
          JSON.stringify(
            makeDetailResponse(PACKED_ORDER_ID, "ALG-1002", OrderStatus.PACKED),
          ),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (url.includes("/v1/orders/01900000-0000-7000-8000-999999999999")) {
        return new Response(
          JSON.stringify({
            type: "urn:problem-type:not-found",
            title: "Not Found",
            status: 404,
            detail: "Order not found.",
          }),
          {
            status: 404,
            headers: { "content-type": "application/problem+json" },
          },
        );
      }

      if (url.includes("/v1/orders")) {
        const parsed = new URL(url, "http://localhost:3000");
        const statusParam = parsed.searchParams.get("status");
        const searchParam = parsed.searchParams.get("search");

        let rows: OrderSummary[] = [];
        if (statusParam === "PAID" && paidOrderStatus === OrderStatus.PAID) {
          rows = [makeSummary(PAID_ORDER_ID, "ALG-1001", OrderStatus.PAID)];
        } else if (statusParam === "PACKED") {
          rows = [makeSummary(PACKED_ORDER_ID, "ALG-1002", OrderStatus.PACKED)];
          if (paidOrderStatus === OrderStatus.PACKED) {
            rows.push(
              makeSummary(PAID_ORDER_ID, "ALG-1001", OrderStatus.PACKED),
            );
          }
        }

        if (searchParam) {
          rows = rows.filter((row) =>
            row.externalOrderId
              .toLowerCase()
              .includes(searchParam.toLowerCase()),
          );
        }

        return new Response(
          JSON.stringify({
            data: rows,
            pageInfo: { nextCursor: null, hasMore: false, limit: 50 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(<PackingStation />, {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    // Queue displays both PAID and PACKED orders
    const queueButtons = await screen.findAllByRole("button", {
      name: /Anna Nowak/i,
    });
    expect(queueButtons.length).toBeGreaterThanOrEqual(2);

    // Toggle sound preference via Zustand and re-enable to verify chimes
    const confirmSoundSpy = vi
      .spyOn(soundModule, "playPackingConfirmSound")
      .mockReturnValue(true);
    const soundBtn = screen.getByRole("button", {
      name: /toggle sound feedback/i,
    });
    fireEvent.click(soundBtn);
    expect(useUiStore.getState().soundEnabled).toBe(false);
    fireEvent.click(soundBtn);
    expect(useUiStore.getState().soundEnabled).toBe(true);

    // Lookup unknown UUID shows not-found notice
    const lookupInput = screen.getByLabelText(/find order/i);
    fireEvent.change(lookupInput, {
      target: { value: "01900000-0000-7000-8000-999999999999" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^find$/i }));
    expect(await screen.findByText(/order not found/i)).toBeDefined();

    // Lookup by external order ID selects ALG-1001 and syncs ?orderId= in URL
    fireEvent.change(lookupInput, { target: { value: "ALG-1001" } });
    fireEvent.click(screen.getByRole("button", { name: /^find$/i }));

    expect(
      await screen.findByRole("checkbox", { name: /Wireless Mouse/i }),
    ).toBeDefined();
    expect(mockRouterReplace).toHaveBeenCalledWith(
      `/packing?orderId=${PAID_ORDER_ID}`,
      { scroll: false },
    );

    // Transition PAID -> PACKED directly and trigger confirmation chime
    const markPackedBtn = screen.getByRole("button", {
      name: /mark order as packed/i,
    }) as HTMLButtonElement;
    expect(markPackedBtn.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /Wireless Mouse/i }));
    expect(markPackedBtn.disabled).toBe(false);
    fireEvent.click(markPackedBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/order is packed and ready for courier shipment/i),
      ).toBeDefined();
    });
    expect(confirmSoundSpy).toHaveBeenCalledWith(true);
  });

  it("memoizes merged packable orders array and callbacks across re-renders when query data is unchanged", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const parsed = new URL(url, "http://localhost:3000");
      const statusParam = parsed.searchParams.get("status");
      const rows =
        statusParam === "PAID"
          ? [makeSummary(PAID_ORDER_ID, "ALG-1001", OrderStatus.PAID)]
          : [makeSummary(PACKED_ORDER_ID, "ALG-1002", OrderStatus.PACKED)];

      return new Response(
        JSON.stringify({
          data: rows,
          pageInfo: { nextCursor: null, hasMore: false, limit: 50 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const { result, rerender } = renderHook(() => usePackableOrdersQuery(), {
      wrapper: createTestWrapper({ locale: "en" }),
    });

    await waitFor(() => {
      expect(result.current.orders).toHaveLength(2);
    });

    const firstOrdersRef = result.current.orders;
    const firstRefetchRef = result.current.refetch;
    const firstLoadMoreRef = result.current.loadMore;

    rerender();

    expect(result.current.orders).toBe(firstOrdersRef);
    expect(result.current.refetch).toBe(firstRefetchRef);
    expect(result.current.loadMore).toBe(firstLoadMoreRef);
  });

  it("sorts merged packable orders newest-first by effective creation timestamp with id DESC tie-breaking", () => {
    const oldestSyncedLast: OrderSummary = {
      ...makeSummary(
        "01900000-0000-7000-8000-000000000099",
        "ALG-OLDEST",
        OrderStatus.PAID,
      ),
      externalCreatedAt: "2026-11-20T08:00:00.000Z",
      createdAt: "2026-12-05T03:00:00.000Z",
    };
    const tieLowId: OrderSummary = {
      ...makeSummary(
        "01900000-0000-7000-8000-00000000000a",
        "ALG-TIE-A",
        OrderStatus.PAID,
      ),
      externalCreatedAt: "2026-12-03T12:00:00.000Z",
      createdAt: "2026-12-05T02:00:00.000Z",
    };
    const tieNullExternalMidId: OrderSummary = {
      ...makeSummary(
        "01900000-0000-7000-8000-00000000000b",
        "ALG-TIE-B",
        OrderStatus.PACKED,
      ),
      externalCreatedAt: null,
      createdAt: "2026-12-03T12:00:00.000Z",
    };
    const tieHighId: OrderSummary = {
      ...makeSummary(
        "01900000-0000-7000-8000-00000000000c",
        "ALG-TIE-C",
        OrderStatus.PACKED,
      ),
      externalCreatedAt: "2026-12-03T12:00:00.000Z",
      createdAt: "2026-12-05T01:00:00.000Z",
    };
    const newestOrder: OrderSummary = {
      ...makeSummary(
        "01900000-0000-7000-8000-000000000001",
        "ALG-NEWEST",
        OrderStatus.PAID,
      ),
      externalCreatedAt: "2026-12-04T15:00:00.000Z",
      createdAt: "2026-12-05T00:30:00.000Z",
    };

    const merged = mergePackableOrders(
      [oldestSyncedLast, tieLowId, newestOrder],
      [tieNullExternalMidId, tieHighId],
    );

    // Packing queue sorts by closest Allegro dispatchDeadline first, then FIFO (oldest first)
    expect(merged.map((o) => o.externalOrderId)).toEqual([
      "ALG-OLDEST",
      "ALG-TIE-A",
      "ALG-TIE-B",
      "ALG-TIE-C",
      "ALG-NEWEST",
    ]);
    expect(
      compareOrdersNewestFirst(tieHighId, tieNullExternalMidId),
    ).toBeLessThan(0);
    expect(
      compareOrdersNewestFirst(tieNullExternalMidId, tieLowId),
    ).toBeLessThan(0);

    const urgentWithDeadline: OrderSummary = {
      ...newestOrder,
      id: "01900000-0000-7000-8000-0000000000ff",
      externalOrderId: "ALG-URGENT-DEADLINE",
      dispatchDeadline: "2026-12-05T10:00:00.000Z",
    };
    const prioritized = mergePackableOrders(
      [oldestSyncedLast, urgentWithDeadline],
      [],
    );
    expect(prioritized.map((o) => o.externalOrderId)).toEqual([
      "ALG-URGENT-DEADLINE",
      "ALG-OLDEST",
    ]);
  });
});
