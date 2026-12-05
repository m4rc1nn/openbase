import { describe, expect, it } from "vitest";
import {
  AllegroApiError,
  AllegroAuthorizationError,
  AllegroMarketplaceAdapter,
  isAllegroWzaShipmentUuid,
} from "../src/index";

const CREDENTIALS = {
  accessToken: "mock-allegro-token",
  baseUrl: "https://api.allegro.mock",
  accountId: "018d4d7a-1234-7000-8000-000000000001",
  integrationId: "018d4d7a-1234-7000-8000-000000000002",
};

describe("Allegro Shipment Management (WzA) & Existing Shipments", () => {
  it("detects WzA UUIDs vs legacy Base64 shipment IDs", () => {
    expect(
      isAllegroWzaShipmentUuid("029db5f7-34c7-4988-bc87-2a6dd755a9c5"),
    ).toBe(true);
    expect(isAllegroWzaShipmentUuid("REhMOjEyMzQ1Njc4OTEwUEw=")).toBe(false);
  });

  it("fetches existing checkout-form shipments and downloads A6 PDF labels", async () => {
    const shipmentUuid = "029db5f7-34c7-4988-bc87-2a6dd755a9c5";
    const pdfSample = Buffer.from("%PDF-1.4\n%mock-a6-label\n", "utf8");

    const mockFetcher: typeof fetch = async (url, init) => {
      const urlStr = url.toString();
      if (urlStr.endsWith("/order/checkout-forms/cf-1/shipments")) {
        return new Response(
          JSON.stringify({
            shipments: [
              {
                id: shipmentUuid,
                waybill: "INPOST123456",
                carrierId: "INPOST",
                carrierName: null,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        urlStr.endsWith("/shipment-management/label") &&
        init?.method === "POST"
      ) {
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({
          shipmentIds: [shipmentUuid],
          pageSize: "A6",
        });
        return new Response(pdfSample, {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });
    const existing = await adapter.getExistingOrderShipments(
      CREDENTIALS,
      "cf-1",
    );
    expect(existing).toHaveLength(1);
    expect(existing[0]?.waybill).toBe("INPOST123456");

    const pdf = await adapter.downloadWzaLabelA6Pdf(CREDENTIALS, [
      shipmentUuid,
    ]);
    expect(pdf.equals(pdfSample)).toBe(true);
    adapter.destroy();
  });

  it("lists delivery services, enforces COD insurance >= cashOnDelivery, and creates WzA shipment + A6 label", async () => {
    const commandId = "14e142cf-e8e0-48cc-bcf6-399b5fd90b32";
    const shipmentId = "029db5f7-34c7-4988-bc87-2a6dd755a9c5";
    const pdfSample = Buffer.from("%PDF-1.4\n%wza-label\n", "utf8");
    let pollCalls = 0;

    const mockFetcher: typeof fetch = async (url, init) => {
      const urlStr = url.toString();
      if (urlStr.endsWith("/shipment-management/delivery-services")) {
        return new Response(
          JSON.stringify({
            services: [
              {
                id: {
                  deliveryMethodId: "method-inpost",
                  credentialsId: null,
                },
                name: "Allegro Paczkomat InPost",
                carrierId: "INPOST",
                owner: "ALLEGRO",
                cashOnDelivery: { forceRequireIban: false },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        urlStr.endsWith("/shipment-management/shipments/create-commands") &&
        init?.method === "POST"
      ) {
        return new Response(
          JSON.stringify({ commandId, status: "IN_PROGRESS" }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (
        urlStr.endsWith(
          `/shipment-management/shipments/create-commands/${commandId}`,
        )
      ) {
        pollCalls += 1;
        return new Response(
          JSON.stringify({
            commandId,
            status: "SUCCESS",
            shipmentId,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.endsWith(`/shipment-management/shipments/${shipmentId}`)) {
        return new Response(
          JSON.stringify({
            id: shipmentId,
            carrier: "INPOST",
            packages: [{ waybill: "620000111222333", type: "PACKAGE" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (urlStr.endsWith("/shipment-management/label")) {
        return new Response(pdfSample, {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });
    const services = await adapter.listDeliveryServices(CREDENTIALS);
    expect(services).toHaveLength(1);
    expect(services[0]?.id.deliveryMethodId).toBe("method-inpost");

    // COD without sufficient insurance is rejected before hitting Allegro API
    await expect(
      adapter.createWzaShipmentAndLabel(
        CREDENTIALS,
        {
          commandId,
          deliveryMethodId: "method-inpost",
          sender: {
            name: "Sklep",
            street: "Prosta 1",
            postalCode: "00-850",
            city: "Warszawa",
            countryCode: "PL",
            email: "sklep@example.com",
            phone: "+48500100200",
          },
          receiver: {
            name: "Jan Kowalski",
            street: "Zlota 5",
            postalCode: "00-019",
            city: "Warszawa",
            countryCode: "PL",
            email: "jan@example.com",
            phone: "+48600100200",
            point: "WAW01M",
          },
          referenceNumber: "cf-cod-1",
          packages: [
            {
              type: "PACKAGE",
              weight: { value: "1.00", unit: "KILOGRAMS" },
            },
          ],
          cashOnDelivery: { amount: "100.00", currency: "PLN" },
          insurance: { amount: "50.00", currency: "PLN" },
        },
        { pollDelayMs: 0 },
      ),
    ).rejects.toBeInstanceOf(AllegroApiError);

    const created = await adapter.createWzaShipmentAndLabel(
      CREDENTIALS,
      {
        commandId,
        deliveryMethodId: "method-inpost",
        sender: {
          name: "Sklep",
          street: "Prosta 1",
          postalCode: "00-850",
          city: "Warszawa",
          countryCode: "PL",
          email: "sklep@example.com",
          phone: "+48500100200",
        },
        receiver: {
          name: "Jan Kowalski",
          street: "Zlota 5",
          postalCode: "00-019",
          city: "Warszawa",
          countryCode: "PL",
          email: "jan@example.com",
          phone: "+48600100200",
          point: "WAW01M",
        },
        referenceNumber: "cf-cod-1",
        packages: [
          {
            type: "PACKAGE",
            weight: { value: "1.00", unit: "KILOGRAMS" },
          },
        ],
        cashOnDelivery: { amount: "100.00", currency: "PLN" },
        insurance: { amount: "100.00", currency: "PLN" },
      },
      { pollDelayMs: 0 },
    );

    expect(pollCalls).toBe(1);
    expect(created.shipmentId).toBe(shipmentId);
    expect(created.waybill).toBe("620000111222333");
    expect(created.carrier).toBe("INPOST");
    expect(created.labelPdf.equals(pdfSample)).toBe(true);
    adapter.destroy();
  });

  it("throws AllegroAuthorizationError on HTTP 403 when shipment scopes are missing", async () => {
    const mockFetcher: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          errors: [
            {
              code: "ACCESS_DENIED",
              message: "Missing scope allegro:api:shipments:read",
            },
          ],
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );

    const adapter = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });
    await expect(
      adapter.listDeliveryServices(CREDENTIALS),
    ).rejects.toBeInstanceOf(AllegroAuthorizationError);
    adapter.destroy();
  });
});
