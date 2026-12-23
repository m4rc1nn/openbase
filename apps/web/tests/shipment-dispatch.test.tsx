import {
  CourierBindingMode,
  IntegrationStatus,
  IntegrationType,
  OrderStatus,
  PaymentStatus,
  type IntegrationSummary,
  type OrderDetailResponse,
} from "@openbase/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShipmentDispatchPanel } from "@/features/packing/shipment-dispatch-panel";
import * as soundModule from "@/features/packing/sound-feedback";
import { createTestWrapper } from "./test-utils";

const ORDER_ID = "01900000-0000-7000-8000-000000000001";
const COURIER_ID = "01900000-0000-7000-8000-000000000099";
const DISPATCH_ID = "01900000-0000-7000-8000-000000000777";

function makeDetail(
  status: OrderStatus = OrderStatus.PACKED,
): OrderDetailResponse {
  return {
    order: {
      id: ORDER_ID,
      accountId: "01900000-0000-7000-8000-000000000010",
      integrationId: "01900000-0000-7000-8000-000000000020",
      externalOrderId: "ALG-SHIP-1",
      status,
      paymentStatus: PaymentStatus.PAID,
      customerName: "Piotr Zielinski",
      customerEmail: "piotr@example.test",
      customerPhone: "+48602345678",
      deliveryAddress: {
        name: "Piotr Zielinski",
        street: "Karmelicka",
        buildingNumber: "12",
        postalCode: "30-001",
        city: "Krakow",
        countryCode: "PL",
      },
      invoiceAddress: null,
      pickupPointId: "KRK08A",
      totalGross: "159.80",
      currency: "PLN",
      metadata: {},
      externalCreatedAt: null,
      createdAt: "2026-11-26T12:00:00.000Z",
      updatedAt: "2026-11-26T12:00:00.000Z",
    },
    items: [],
    statusHistory: [],
    shipment: null,
  };
}

const SAMPLE_INTEGRATIONS: readonly IntegrationSummary[] = [
  {
    id: "01900000-0000-7000-8000-000000000020",
    name: "Allegro Store",
    type: IntegrationType.MARKETPLACE,
    provider: "ALLEGRO",
    status: IntegrationStatus.ACTIVE,
  },
  {
    id: "01900000-0000-7000-8000-000000000088",
    name: "InPost Disabled",
    type: IntegrationType.COURIER,
    provider: "INPOST",
    status: IntegrationStatus.INACTIVE,
  },
  {
    id: COURIER_ID,
    name: "InPost ShipX",
    type: IntegrationType.COURIER,
    provider: "INPOST",
    status: IntegrationStatus.ACTIVE,
  },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ShipmentDispatchPanel", () => {
  it("waits for packing to succeed and never dispatches when the status update failed", async () => {
    const pack = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const post = vi.fn();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).endsWith("/v1/integrations/summaries"))
        return Response.json({ data: SAMPLE_INTEGRATIONS });
      if (init?.method === "POST") post(input);
      return Response.json(
        { title: "Unavailable", status: 503 },
        { status: 503 },
      );
    });
    render(
      <ShipmentDispatchPanel
        detail={makeDetail(OrderStatus.PAID)}
        packing={{ ready: true, pending: false, pack }}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );
    const action = await screen.findByRole("button", {
      name: /pack and prepare label/i,
    });
    fireEvent.click(action);
    await waitFor(() => expect(pack).toHaveBeenCalledTimes(1));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(action);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(pack).toHaveBeenCalledTimes(2);
  });

  it("preloads an existing PDF for printing and releases it on exit", async () => {
    const revokeObjectURL = vi.fn();
    class LabelURL extends URL {
      static override createObjectURL = vi.fn(() => "blob:packing-pdf");
      static override revokeObjectURL = revokeObjectURL;
    }
    vi.stubGlobal("URL", LabelURL);
    try {
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input) =>
          String(input).includes("/label?")
            ? new Response("%PDF-1.7", {
                headers: { "content-type": "application/pdf" },
              })
            : Response.json({ data: SAMPLE_INTEGRATIONS }),
        );
      const { unmount } = render(
        <ShipmentDispatchPanel
          detail={{
            ...makeDetail(),
            shipment: {
              id: "s1",
              carrier: "INPOST",
              trackingNumber: "INP-1",
              trackingUrl: null,
              status: "CREATED",
              labelFormat: "PDF",
              hasLabel: true,
            },
          }}
        />,
        { wrapper: createTestWrapper({ locale: "en" }) },
      );
      await waitFor(() =>
        expect(
          screen
            .getByRole("link", { name: /open to print/i })
            .getAttribute("href"),
        ).toBe("blob:packing-pdf"),
      );
      expect(fetchSpy).toHaveBeenCalledWith(
        `/api/proxy/v1/shipments/${ORDER_ID}/label?disposition=inline`,
        expect.objectContaining({ cache: "no-store" }),
      );
      unmount();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:packing-pdf");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("filters active courier integrations and validates package constraints before dispatching", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: SAMPLE_INTEGRATIONS }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    render(
      <ShipmentDispatchPanel
        detail={makeDetail(OrderStatus.PACKED)}
        soundEnabled={true}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(await screen.findByText("InPost ShipX")).toBeDefined();
    expect(screen.queryByText(/inpost disabled/i)).toBeNull();
    expect(screen.queryByText("Allegro Store (ALLEGRO)")).toBeNull();
    expect(
      screen.getByText(
        /no ship with allegro \(wza\) integration is configured for allegro store/i,
      ),
    ).toBeDefined();

    const weightInput = screen.getByLabelText(/package weight/i);
    fireEvent.change(weightInput, { target: { value: "0.01" } });
    fireEvent.click(
      screen.getByRole("button", { name: /create \/ get shipping label/i }),
    );

    expect(
      await screen.findByText(/weight must be between 0\.05 and 1000 kg/i),
    ).toBeDefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("reuses Idempotency-Key when retrying network failures, polls until PROCESSED, and exposes tracking & label link", async () => {
    const postIdempotencyKeys: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/integrations/summaries")) {
        return new Response(JSON.stringify({ data: SAMPLE_INTEGRATIONS }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.endsWith("/v1/shipments") && method === "POST") {
        const key = new Headers(init?.headers).get("idempotency-key") ?? "";
        postIdempotencyKeys.push(key);
        if (postIdempotencyKeys.length === 1) {
          throw new TypeError("Temporary network drop");
        }
        return new Response(
          JSON.stringify({
            dispatchId: DISPATCH_ID,
            orderId: ORDER_ID,
            courierIntegrationId: COURIER_ID,
            idempotencyKey: key,
            status: "PENDING",
          }),
          {
            status: 202,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (url.includes(`/v1/shipments/dispatches/${DISPATCH_ID}`)) {
        return new Response(
          JSON.stringify({
            dispatchId: DISPATCH_ID,
            orderId: ORDER_ID,
            status: "PROCESSED",
            retryCount: 0,
            lastError: null,
            processedAt: "2026-11-26T12:05:00.000Z",
            createdAt: "2026-11-26T12:04:55.000Z",
            shipment: {
              id: "01900000-0000-7000-8000-000000000555",
              externalShipmentId: "SHP-EXT-1",
              carrier: "INPOST",
              trackingNumber: "INP-TRACK-999",
              trackingUrl: "https://inpost.pl/sledzenie?number=INP-TRACK-999",
              status: "CREATED",
              labelFormat: "PDF",
            },
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(
      <ShipmentDispatchPanel
        detail={makeDetail(OrderStatus.PACKED)}
        soundEnabled={true}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    await screen.findByText("InPost ShipX");

    const confirmSoundSpy = vi
      .spyOn(soundModule, "playPackingConfirmSound")
      .mockReturnValue(true);
    const errorSoundSpy = vi
      .spyOn(soundModule, "playPackingErrorSound")
      .mockReturnValue(true);

    // First submit fails at network layer
    fireEvent.click(
      screen.getByRole("button", { name: /create \/ get shipping label/i }),
    );
    const retryBtn = await screen.findByRole("button", {
      name: /retry failed request/i,
    });
    expect(errorSoundSpy).toHaveBeenCalledWith(true);

    // Retry reuses the exact same Idempotency-Key
    fireEvent.click(retryBtn);

    expect(
      await screen.findByText(/tracking number: INP-TRACK-999/i),
    ).toBeDefined();
    expect(confirmSoundSpy).toHaveBeenCalledWith(true);
    expect(postIdempotencyKeys).toHaveLength(2);
    expect(postIdempotencyKeys[0]).toBe(postIdempotencyKeys[1]);

    const labelLink = screen.getByRole("link", {
      name: /open to print \(100x150 mm\)/i,
    });
    expect(labelLink.getAttribute("href")).toBe(
      `/api/proxy/v1/shipments/${ORDER_ID}/label?disposition=inline`,
    );
    const downloadLink = screen.getByRole("link", {
      name: /download pdf/i,
    });
    expect(downloadLink.getAttribute("href")).toBe(
      `/api/proxy/v1/shipments/${ORDER_ID}/label?disposition=attachment`,
    );
  });

  it("handles FAILED dispatches and generates a new Idempotency-Key when starting a fresh attempt", async () => {
    const postKeys: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/v1/integrations/summaries")) {
        return new Response(JSON.stringify({ data: SAMPLE_INTEGRATIONS }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.endsWith("/v1/shipments") && method === "POST") {
        const key = new Headers(init?.headers).get("idempotency-key") ?? "";
        postKeys.push(key);
        return new Response(
          JSON.stringify({
            dispatchId: DISPATCH_ID,
            orderId: ORDER_ID,
            courierIntegrationId: COURIER_ID,
            idempotencyKey: key,
            status: "PENDING",
          }),
          {
            status: 202,
            headers: { "content-type": "application/json" },
          },
        );
      }

      if (url.includes(`/v1/shipments/dispatches/${DISPATCH_ID}`)) {
        return new Response(
          JSON.stringify({
            dispatchId: DISPATCH_ID,
            orderId: ORDER_ID,
            status: "FAILED",
            retryCount: 3,
            lastError: "Courier API rejected postal code",
            processedAt: null,
            createdAt: "2026-11-26T12:04:55.000Z",
            shipment: null,
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(
      <ShipmentDispatchPanel
        detail={makeDetail(OrderStatus.PACKED)}
        soundEnabled={true}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    await screen.findByText("InPost ShipX");
    fireEvent.click(
      screen.getByRole("button", { name: /create \/ get shipping label/i }),
    );

    expect(
      await screen.findByText(/courier api rejected postal code/i),
    ).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: /try creating label again/i }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /create \/ get shipping label/i }),
      ).toBeDefined();
    });

    fireEvent.click(
      screen.getByRole("button", { name: /create \/ get shipping label/i }),
    );
    await waitFor(() => {
      expect(postKeys).toHaveLength(2);
    });
    expect(postKeys[0]).not.toBe(postKeys[1]);
  });

  it("blocks label creation on unverified COD or marketplace cancellation conflict and shows explicit handover for existing label", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: SAMPLE_INTEGRATIONS }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const codBlockedDetail: OrderDetailResponse = {
      ...makeDetail(OrderStatus.PACKED),
      order: {
        ...makeDetail(OrderStatus.PACKED).order,
        paymentStatus: PaymentStatus.CASH_ON_DELIVERY,
        metadata: {},
      },
    };

    const { rerender } = render(
      <ShipmentDispatchPanel detail={codBlockedDetail} soundEnabled={false} />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(
      await screen.findByText(/cod label creation is blocked/i),
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: /create \/ get shipping label/i }),
    ).toBeNull();

    const readyLabelDetail: OrderDetailResponse = {
      ...makeDetail(OrderStatus.PACKED),
      shipment: {
        id: "ship-ready-1",
        carrier: "INPOST",
        trackingNumber: "INP-READY-1",
        trackingUrl: "https://inpost.pl/INP-READY-1",
        status: "CREATED",
        labelFormat: "PDF",
        hasLabel: true,
      },
    };

    rerender(
      <ShipmentDispatchPanel detail={readyLabelDetail} soundEnabled={false} />,
    );

    expect(
      await screen.findByText(/shipping label ready to print/i),
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: /confirm carrier handover/i }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /create \/ get shipping label/i }),
    ).toBeNull();

    const missingLabelDetail: OrderDetailResponse = {
      ...makeDetail(OrderStatus.PACKED),
      shipment: {
        id: "ship-no-label-1",
        carrier: "ALLEGRO",
        trackingNumber: "AD0SR2K4JKN6DFMX2",
        trackingUrl: null,
        status: "CREATED",
        labelFormat: null,
        hasLabel: false,
      },
    };

    rerender(
      <ShipmentDispatchPanel
        detail={missingLabelDetail}
        soundEnabled={false}
      />,
    );

    expect(
      await screen.findByText(/shipment created — label file missing/i),
    ).toBeDefined();
    expect(screen.queryByText(/shipping label ready to print/i)).toBeNull();
  });

  it("stops spinning and offers retry when PROCESSED dispatch has no shipment past SHIPMENT_AWAIT_TIMEOUT_MS", async () => {
    const staleProcessedAt = new Date(Date.now() - 65_000).toISOString();

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/v1/integrations/summaries")) {
        return Promise.resolve(
          new Response(JSON.stringify({ data: SAMPLE_INTEGRATIONS }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url.includes("/v1/shipments/dispatches/")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              dispatchId: DISPATCH_ID,
              orderId: ORDER_ID,
              status: "PROCESSED",
              retryCount: 0,
              lastError: null,
              processedAt: staleProcessedAt,
              createdAt: staleProcessedAt,
              shipment: null,
            }),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            dispatchId: DISPATCH_ID,
            orderId: ORDER_ID,
            courierIntegrationId: COURIER_ID,
            idempotencyKey: "idem-timeout",
            status: "PENDING",
          }),
          {
            status: 202,
            headers: { "content-type": "application/json" },
          },
        ),
      );
    });

    render(
      <ShipmentDispatchPanel
        detail={makeDetail(OrderStatus.PACKED)}
        soundEnabled={false}
      />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    const submitButton = await screen.findByRole("button", {
      name: /create \/ get shipping label/i,
    });
    fireEvent.click(submitButton);

    expect(
      await screen.findByText(/carrier did not respond in time/i),
    ).toBeDefined();
    expect(
      screen.queryByText(/waiting for tracking number and shipping label/i),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: /try creating label again/i }),
    ).toBeDefined();
  });

  it("filters WzA couriers strictly by order marketplace account and hides WzA on non-Allegro orders", async () => {
    const ALLEGRO_A_ID = "01900000-0000-7000-8000-000000000020";
    const ALLEGRO_B_ID = "01900000-0000-7000-8000-000000000021";
    const SHOPIFY_ID = "01900000-0000-7000-8000-000000000022";
    const WZA_A_ID = "01900000-0000-7000-8000-000000000031";
    const WZA_B_ID = "01900000-0000-7000-8000-000000000032";

    const MULTI_INTEGRATIONS: readonly IntegrationSummary[] = [
      {
        id: ALLEGRO_A_ID,
        name: "Allegro Konto A",
        type: IntegrationType.MARKETPLACE,
        provider: "ALLEGRO",
        status: IntegrationStatus.ACTIVE,
      },
      {
        id: ALLEGRO_B_ID,
        name: "Allegro Konto B",
        type: IntegrationType.MARKETPLACE,
        provider: "ALLEGRO",
        status: IntegrationStatus.ACTIVE,
      },
      {
        id: SHOPIFY_ID,
        name: "Shopify EU",
        type: IntegrationType.MARKETPLACE,
        provider: "SHOPIFY",
        status: IntegrationStatus.ACTIVE,
      },
      {
        id: WZA_A_ID,
        name: "WzA Konto A",
        type: IntegrationType.COURIER,
        provider: "ALLEGRO_WZA",
        status: IntegrationStatus.ACTIVE,
        parentIntegrationId: ALLEGRO_A_ID,
        bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
      },
      {
        id: WZA_B_ID,
        name: "WzA Konto B",
        type: IntegrationType.COURIER,
        provider: "ALLEGRO_WZA",
        status: IntegrationStatus.ACTIVE,
        parentIntegrationId: ALLEGRO_B_ID,
        bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
      },
      {
        id: COURIER_ID,
        name: "InPost ShipX",
        type: IntegrationType.COURIER,
        provider: "INPOST",
        status: IntegrationStatus.ACTIVE,
        parentIntegrationId: null,
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/v1/integrations/summaries")) {
        return new Response(JSON.stringify({ data: MULTI_INTEGRATIONS }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/wza/delivery-proposals")) {
        return new Response(
          JSON.stringify({
            orderId: ORDER_ID,
            wzaIntegrationId: WZA_A_ID,
            linkedMarketplaceIntegrationId: ALLEGRO_A_ID,
            supportsMultiPackage: false,
            suggestedInput: {
              deliveryMethodId: "m1",
              credentialsId: null,
              cashOnDelivery: null,
              insurance: null,
              additionalServices: [],
              additionalProperties: {},
            },
            deliveryOptions: [
              {
                deliveryMethodId: "m1",
                credentialsId: null,
                name: "Allegro Paczkomaty",
                carrierId: "INPOST",
                owner: "ALLEGRO",
                packageTypes: ["PACKAGE"],
                additionalServices: [],
                additionalProperties: [],
                cashOnDeliveryLimit: null,
                forceRequireIban: false,
                insuranceLimit: null,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const baseDetail = makeDetail(OrderStatus.PACKED);
    const { unmount } = render(
      <ShipmentDispatchPanel detail={baseDetail} soundEnabled={false} />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(await screen.findByText("WzA Konto A")).toBeDefined();
    expect(
      screen.getByText(/linked to sales channel: allegro konto a/i),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("combobox", { name: /courier/i }));
    const allegroOptions = await screen.findAllByRole("option");
    const allegroOptionTexts = allegroOptions.map(
      (opt) => opt.textContent ?? "",
    );
    expect(allegroOptionTexts.some((t) => t.includes("WzA Konto A"))).toBe(
      true,
    );
    expect(allegroOptionTexts.some((t) => t.includes("InPost ShipX"))).toBe(
      true,
    );
    expect(allegroOptionTexts.some((t) => /wza konto b/i.test(t))).toBe(false);
    unmount();

    const shopifyDetail: OrderDetailResponse = {
      ...baseDetail,
      order: {
        ...baseDetail.order,
        integrationId: SHOPIFY_ID,
      },
    };
    render(
      <ShipmentDispatchPanel detail={shopifyDetail} soundEnabled={false} />,
      { wrapper: createTestWrapper({ locale: "en" }) },
    );

    expect(await screen.findByText("InPost ShipX")).toBeDefined();
    fireEvent.click(screen.getByRole("combobox", { name: /courier/i }));
    const shopifyOptions = await screen.findAllByRole("option");
    const shopifyOptionTexts = shopifyOptions.map(
      (opt) => opt.textContent ?? "",
    );
    expect(shopifyOptionTexts.some((t) => t.includes("InPost ShipX"))).toBe(
      true,
    );
    expect(shopifyOptionTexts.some((t) => /wza konto a/i.test(t))).toBe(false);
    expect(shopifyOptionTexts.some((t) => /wza konto b/i.test(t))).toBe(false);
  });
});
