import { describe, expect, it, vi } from "vitest";
import { LabelFormat } from "@openbase/contracts";
import {
  IntegrationApiError,
  IntegrationNotFoundError,
} from "@openbase/integrations-core";
import { ErliMarketplaceAdapter } from "../src/adapter";
import {
  formatErliParcelError,
  isErliBrokeredDeliveryMethod,
  isErliParcelId,
  mapErliParcelStatusToState,
  parseErliParcelStatus,
  type ErliParcel,
} from "../src/schemas/shipping";
import {
  ErliShippingClient,
  isDisallowedDocumentHost,
} from "../src/client/shipping-client";
import { ErliBaseClient } from "../src/client/base-client";
import { ErliShippingCourierAdapter } from "../src/shipping-adapter";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function pdfResponse(
  bytes: Uint8Array = Buffer.from("%PDF-1.4\ntest"),
): Response {
  return new Response(Buffer.from(bytes), {
    status: 200,
    headers: { "Content-Type": "application/pdf" },
  });
}

function makeParcel(overrides: Partial<ErliParcel> = {}): ErliParcel {
  return {
    id: 501,
    type: "internal",
    orderId: "260101x1234",
    dimensions: { width: 200, height: 100, length: 300, weight: 1500 },
    status: "readyToSend",
    shipping: {
      typeId: "erliPaczkomat",
      registeredAt: "2027-01-01T10:00:00.000Z",
    },
    createdAt: "2027-01-01T10:00:00.000Z",
    updatedAt: "2027-01-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("Erli shipping schemas & helpers", () => {
  it("classifies Erli-brokered delivery method IDs and parcel IDs", () => {
    expect(isErliBrokeredDeliveryMethod("erliPaczkomat")).toBe(true);
    expect(isErliBrokeredDeliveryMethod("erliDPDKurier10kg")).toBe(true);
    expect(isErliBrokeredDeliveryMethod("internalDhlDeCourier5kg")).toBe(true);
    expect(isErliBrokeredDeliveryMethod("inPost")).toBe(false);
    expect(isErliBrokeredDeliveryMethod("dpdCod")).toBe(false);
    expect(isErliBrokeredDeliveryMethod(null)).toBe(false);

    expect(isErliParcelId("501")).toBe(true);
    expect(isErliParcelId("0")).toBe(false);
    expect(isErliParcelId("abc")).toBe(false);
  });

  it("parses open Erli parcel statuses and maps them to normalized states", () => {
    expect(parseErliParcelStatus("delivered")).toBe("delivered");
    expect(parseErliParcelStatus("futureErliStatus")).toBe("unknown");
    expect(mapErliParcelStatusToState("delivered").isDelivered).toBe(true);
    expect(mapErliParcelStatusToState("returned").isReturned).toBe(true);
    expect(mapErliParcelStatusToState("canceled").isCancelled).toBe(true);
    expect(mapErliParcelStatusToState("onTheWay").isInTransit).toBe(true);
    expect(mapErliParcelStatusToState("readyToSend").isInTransit).toBe(false);
  });

  it("formats documented Erli parcel error codes for operators", () => {
    expect(
      formatErliParcelError(1102, "DPD ubezpieczenie nie skonfigurowane"),
    ).toMatch(/DPD insurance/i);
    expect(formatErliParcelError(1211, "Waga za duża")).toMatch(
      /weight or dimensions/i,
    );
    expect(formatErliParcelError(1213, "Anuluj podjazd kuriera")).toMatch(
      /1213/,
    );
  });
});

describe("ErliShippingCourierAdapter", () => {
  it("converts cm/kg to mm/g, omits receiver, applies postingPointId, and polls tracking", async () => {
    const sentBodies: unknown[] = [];
    let searchCalls = 0;

    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/shipping/parcels/") && init?.method === "POST") {
        sentBodies.push(JSON.parse(String(init.body)));
        return jsonResponse([
          makeParcel({ id: 101, trackingNumber: null }),
          makeParcel({ id: 102, trackingNumber: null }),
        ]);
      }
      if (url.endsWith("/shipping/parcels/_search")) {
        searchCalls += 1;
        return jsonResponse([
          makeParcel({
            id: 101,
            trackingNumber: searchCalls === 1 ? null : "623000000000001",
          }),
          makeParcel({
            id: 102,
            trackingNumber: searchCalls === 1 ? null : "623000000000002",
          }),
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const adapter = new ErliShippingCourierAdapter({
      fetcher,
      pollAttempts: 3,
      pollDelayMs: 0,
    });

    const result = await adapter.createBoundShipments(
      { apiKey: "erli-secret-key" },
      {
        externalOrderId: "260101x1234",
        deliveryMethodId: "erliPaczkomat",
        reference: "260101x1234",
        packages: [
          {
            weightKg: 1.25,
            dimensions: { lengthCm: 35, widthCm: 20, heightCm: 8 },
          },
          {
            weightKg: 2.5,
            dimensions: { lengthCm: 40, widthCm: 25, heightCm: 15 },
          },
        ],
        config: {
          defaultPostingPointId: "42",
          additionalInformationTemplate: "Zam. {{orderNumber}}",
        },
      },
    );

    expect(sentBodies[0]).toEqual([
      {
        orderId: "260101x1234",
        dimensions: { width: 200, length: 350, height: 80, weight: 1250 },
        shipping: {
          typeId: "erliPaczkomat",
          postingPointId: 42,
          additionalInformation: "Zam. 260101x1234",
        },
        integrationSource: "shopApi",
      },
      {
        orderId: "260101x1234",
        dimensions: { width: 250, length: 400, height: 150, weight: 2500 },
        shipping: {
          typeId: "erliPaczkomat",
          postingPointId: 42,
          additionalInformation: "Zam. 260101x1234",
        },
        integrationSource: "shopApi",
      },
    ]);
    expect(searchCalls).toBe(2);
    expect(result).toEqual({
      shipmentId: "101",
      trackingNumber: "623000000000001",
      carrier: "INPOST",
      labelFormat: LabelFormat.PDF,
      packages: [
        { packageIndex: 0, shipmentId: "101", waybill: "623000000000001" },
        { packageIndex: 1, shipmentId: "102", waybill: "623000000000002" },
      ],
    });
    adapter.destroy();
  });

  it("falls back to PENDING tracking number when waybill is still generating", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/shipping/parcels/")) {
        return jsonResponse([makeParcel({ id: 201, trackingNumber: null })]);
      }
      return jsonResponse([makeParcel({ id: 201, trackingNumber: null })]);
    });

    const adapter = new ErliShippingCourierAdapter({
      fetcher,
      pollAttempts: 2,
      pollDelayMs: 0,
    });
    const result = await adapter.createBoundShipments(
      { apiKey: "key" },
      {
        externalOrderId: "260101x2222",
        deliveryMethodId: "erliDPDKurier10kg",
        packages: [{ weightKg: 3 }],
      },
    );

    expect(result.trackingNumber).toBe("PENDING");
    expect(result.carrier).toBe("DPD");
    adapter.destroy();
  });

  it("rejects non-Erli delivery methods and surfaces parcel errors", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse([
        makeParcel({
          id: null,
          errors: [
            { errorCode: 1102, errorMessage: "DPD insurance not configured" },
          ],
        }),
      ]),
    );
    const adapter = new ErliShippingCourierAdapter({ fetcher });

    await expect(
      adapter.createBoundShipments(
        { apiKey: "key" },
        {
          externalOrderId: "260101x3333",
          deliveryMethodId: "inPost",
          packages: [{ weightKg: 1 }],
        },
      ),
    ).rejects.toBeInstanceOf(IntegrationApiError);

    await expect(
      adapter.createBoundShipments(
        { apiKey: "key" },
        {
          externalOrderId: "260101x3333",
          deliveryMethodId: "erliDPDKurier5kg",
          packages: [{ weightKg: 1 }],
        },
      ),
    ).rejects.toThrow(/DPD insurance/i);
    adapter.destroy();
  });

  it("downloads labels without leaking Bearer token to third-party origins and rejects unsafe URLs", async () => {
    const requestHeaders = new Map<string, Headers>();
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      requestHeaders.set(url, new Headers(init?.headers));
      if (url.endsWith("/shipping/parcels/501")) {
        return jsonResponse(
          makeParcel({
            id: 501,
            shipping: {
              typeId: "erliPaczkomat",
              registeredAt: "2027-01-01T10:00:00.000Z",
              waybills: ["https://cdn.erli-labels.example/waybill-501.pdf"],
            },
          }),
        );
      }
      if (url === "https://cdn.erli-labels.example/waybill-501.pdf") {
        return pdfResponse(Buffer.from("%PDF-1.4\nlabel-501"));
      }
      if (url.endsWith("/shipping/parcels/502")) {
        return jsonResponse(
          makeParcel({
            id: 502,
            shipping: {
              typeId: "erliPaczkomat",
              registeredAt: "2027-01-01T10:00:00.000Z",
              waybills: ["http://169.254.169.254/latest/meta-data"],
            },
          }),
        );
      }
      if (url.endsWith("/shipping/parcels/503")) {
        return jsonResponse(
          makeParcel({
            id: 503,
            shipping: {
              typeId: "erliPaczkomat",
              registeredAt: "2027-01-01T10:00:00.000Z",
            },
          }),
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const adapter = new ErliShippingCourierAdapter({ fetcher });
    const buffers = await adapter.downloadLabelBuffers(
      { apiKey: "super-secret" },
      ["501"],
    );
    expect(buffers).toHaveLength(1);
    expect(buffers[0]?.toString()).toContain("%PDF-1.4");
    expect(
      requestHeaders
        .get("https://cdn.erli-labels.example/waybill-501.pdf")
        ?.get("Authorization"),
    ).toBeNull();

    await expect(
      adapter.downloadLabelBuffers({ apiKey: "super-secret" }, ["502"]),
    ).rejects.toThrow(/HTTPS/i);

    await expect(
      adapter.downloadLabelBuffers({ apiKey: "super-secret" }, ["503"]),
    ).rejects.toBeInstanceOf(IntegrationNotFoundError);
    adapter.destroy();
  });

  it("cancels parcels, downloads pickup protocols, and normalizes batch tracking statuses", async () => {
    const calls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/shipping/parcels/501") && init?.method === "DELETE") {
        return jsonResponse(makeParcel({ id: 501, status: "canceled" }));
      }
      if (url.includes("/shipping/pickupProtocols?parcelIds=501%2C502")) {
        return jsonResponse({
          url: "https://cdn.erli-labels.example/protocol.pdf",
        });
      }
      if (url === "https://cdn.erli-labels.example/protocol.pdf") {
        return pdfResponse(Buffer.from("%PDF-1.4\nprotocol"));
      }
      if (url.endsWith("/shipping/parcels/_search")) {
        return jsonResponse([
          makeParcel({
            id: 501,
            status: "onTheWay",
            trackingNumber: "TRK-501",
          }),
          makeParcel({
            id: 502,
            status: "delivered",
            trackingNumber: "TRK-502",
          }),
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const adapter = new ErliShippingCourierAdapter({ fetcher });
    await adapter.cancelShipment({ apiKey: "k" }, "501");

    const protocolBuf = await adapter.downloadProtocolPdf({ apiKey: "k" }, [
      "501",
      "502",
    ]);
    expect(protocolBuf.toString()).toContain("protocol");

    const tracked = await adapter.getBatchParcelTracking({ apiKey: "k" }, [
      "501",
      "502",
    ]);
    expect(tracked).toEqual([
      {
        shipmentId: "501",
        trackingNumber: "TRK-501",
        status: "IN_TRANSIT",
        statusDescription: "onTheWay",
        timestamp: "2027-01-01T10:00:00.000Z",
        isDelivered: false,
        isReturned: false,
        isCancelled: false,
      },
      {
        shipmentId: "502",
        trackingNumber: "TRK-502",
        status: "DELIVERED",
        statusDescription: "delivered",
        timestamp: "2027-01-01T10:00:00.000Z",
        isDelivered: true,
        isReturned: false,
        isCancelled: false,
      },
    ]);
    expect(calls).toContain(
      "DELETE https://erli.pl/svc/shop-api/shipping/parcels/501",
    );
    adapter.destroy();
  });

  it("classifies private/loopback/IPv6-mapped hosts and blocks unsafe redirects while attaching an abort signal", async () => {
    expect(isDisallowedDocumentHost("[fc00::1]")).toBe(true);
    expect(isDisallowedDocumentHost("[fd12:3456::1]")).toBe(true);
    expect(isDisallowedDocumentHost("[fe80::1]")).toBe(true);
    expect(isDisallowedDocumentHost("[::1]")).toBe(true);
    expect(isDisallowedDocumentHost("[::ffff:127.0.0.1]")).toBe(true);
    expect(isDisallowedDocumentHost("[::ffff:7f00:1]")).toBe(true);
    expect(isDisallowedDocumentHost("100.64.0.1")).toBe(true);
    expect(isDisallowedDocumentHost("sub.localhost")).toBe(true);
    expect(isDisallowedDocumentHost("cdn.erli.pl")).toBe(false);
    expect(isDisallowedDocumentHost("203.0.113.10")).toBe(false);

    let capturedSignal: AbortSignal | null | undefined;
    let capturedRedirect: RequestRedirect | undefined;
    const redirectFetcher = vi.fn<typeof fetch>(async (input, init) => {
      capturedSignal = init?.signal;
      capturedRedirect = init?.redirect;
      const url = String(input);
      if (url === "https://cdn.erli-labels.example/start.pdf") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://127.0.0.1/internal" },
        });
      }
      return pdfResponse();
    });
    const base = new ErliBaseClient({
      apiKey: "secret",
      fetcher: redirectFetcher,
    });
    const client = new ErliShippingClient(base, { fetcher: redirectFetcher });
    await expect(
      client.downloadDocumentPdf("https://cdn.erli-labels.example/start.pdf"),
    ).rejects.toThrow(/disallowed host/i);
    expect(capturedRedirect).toBe("manual");
    expect(capturedSignal).toBeDefined();
    base.destroy();
  });

  it("rejects out-of-range dimensions/weight, cancels partial batch creations, preserves primary tracking, and requires all parcel labels", async () => {
    const adapter = new ErliShippingCourierAdapter({
      fetcher: vi.fn<typeof fetch>(),
    });
    await expect(
      adapter.createBoundShipments(
        { apiKey: "k" },
        {
          externalOrderId: "260101x1",
          deliveryMethodId: "erliPaczkomat",
          packages: [
            {
              weightKg: 1,
              dimensions: { lengthCm: 250, widthCm: 10, heightCm: 10 },
            },
          ],
        },
      ),
    ).rejects.toThrow(/outside Erli limits/i);

    await expect(
      adapter.createBoundShipments(
        { apiKey: "k" },
        {
          externalOrderId: "260101x1",
          deliveryMethodId: "erliPaczkomat",
          packages: [{ weightKg: 800 }],
        },
      ),
    ).rejects.toThrow(/outside Erli limits/i);
    adapter.destroy();

    const deletedUrls: string[] = [];
    const partialBatchFetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/shipping/parcels/") && init?.method === "POST") {
        return jsonResponse([
          makeParcel({ id: 901 }),
          makeParcel({
            id: null,
            errors: [{ errorCode: 1211, errorMessage: "Too heavy" }],
          }),
        ]);
      }
      if (init?.method === "DELETE") {
        deletedUrls.push(url);
        return jsonResponse(makeParcel({ id: 901, status: "canceled" }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    const partialAdapter = new ErliShippingCourierAdapter({
      fetcher: partialBatchFetcher,
      pollAttempts: 1,
      pollDelayMs: 0,
    });
    await expect(
      partialAdapter.createBoundShipments(
        { apiKey: "k" },
        {
          externalOrderId: "260101x1",
          deliveryMethodId: "erliPaczkomat",
          packages: [{ weightKg: 1 }, { weightKg: 2 }],
        },
      ),
    ).rejects.toThrow(/weight or dimensions/i);
    expect(deletedUrls).toEqual([
      "https://erli.pl/svc/shop-api/shipping/parcels/901",
    ]);
    partialAdapter.destroy();

    // Secondary parcel has tracking, primary does not -> must return PENDING, and poll failure must not throw.
    const pollFailFetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/shipping/parcels/") && init?.method === "POST") {
        return jsonResponse([
          makeParcel({ id: 1001, trackingNumber: null }),
          makeParcel({ id: 1002, trackingNumber: "TRK-OTHER-PARCEL" }),
        ]);
      }
      if (url.endsWith("/shipping/parcels/_search")) {
        return new Response("gateway error", { status: 502 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    const pollFailAdapter = new ErliShippingCourierAdapter({
      fetcher: pollFailFetcher,
      pollAttempts: 2,
      pollDelayMs: 0,
    });
    const created = await pollFailAdapter.createBoundShipments(
      { apiKey: "k" },
      {
        externalOrderId: "260101x1",
        deliveryMethodId: "erliPaczkomat",
        packages: [{ weightKg: 1 }, { weightKg: 1 }],
      },
    );
    expect(created.shipmentId).toBe("1001");
    expect(created.trackingNumber).toBe("PENDING");
    pollFailAdapter.destroy();

    // Partial waybills (only 1 of 2 parcels ready) -> IntegrationNotFoundError.
    const partialLabelsFetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse([
        makeParcel({
          id: 1001,
          shipping: {
            typeId: "erliPaczkomat",
            registeredAt: "2027-01-01T10:00:00.000Z",
            waybills: ["https://cdn.erli-labels.example/1001.pdf"],
          },
        }),
        makeParcel({
          id: 1002,
          shipping: {
            typeId: "erliPaczkomat",
            registeredAt: "2027-01-01T10:00:00.000Z",
          },
        }),
      ]),
    );
    const partialLabelsAdapter = new ErliShippingCourierAdapter({
      fetcher: partialLabelsFetcher,
    });
    await expect(
      partialLabelsAdapter.downloadLabelBuffers({ apiKey: "k" }, [
        "1001",
        "1002",
      ]),
    ).rejects.toBeInstanceOf(IntegrationNotFoundError);
    partialLabelsAdapter.destroy();
  });

  it("filters out canceled and error parcels in ErliMarketplaceAdapter.getExistingOrderShipments", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse([
        makeParcel({
          id: 1,
          status: "canceled",
          trackingNumber: "TRK-CANCEL",
        }),
        makeParcel({ id: 2, status: "error", trackingNumber: null }),
        makeParcel({
          id: 3,
          status: "readyToSend",
          trackingNumber: "TRK-ACTIVE",
        }),
      ]),
    );
    const marketplace = new ErliMarketplaceAdapter({ fetcher });
    const existing = await marketplace.getExistingOrderShipments(
      { apiKey: "k" },
      "260101x9999",
    );
    expect(existing).toEqual([
      {
        shipmentId: "3",
        waybill: "TRK-ACTIVE",
        carrierId: "INPOST",
        nativeShipmentId: "3",
        createdAt: "2027-01-01T10:00:00.000Z",
      },
    ]);
    marketplace.destroy();
  });
});
