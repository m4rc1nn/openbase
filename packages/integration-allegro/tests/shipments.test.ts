import { describe, expect, it } from "vitest";
import {
  AllegroAuthorizationError,
  AllegroMarketplaceAdapter,
  AllegroWzaCourierAdapter,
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

  it("fetches existing checkout-form shipments and downloads A6 PDF labels via AllegroWzaCourierAdapter", async () => {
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

    const marketplace = new AllegroMarketplaceAdapter({ fetcher: mockFetcher });
    const existing = await marketplace.getExistingOrderShipments(
      CREDENTIALS,
      "cf-1",
    );
    expect(existing).toHaveLength(1);
    expect(existing[0]?.waybill).toBe("INPOST123456");
    marketplace.destroy();

    const wza = new AllegroWzaCourierAdapter({ fetcher: mockFetcher });
    const pdf = await wza.downloadWzaLabelA6Pdf(CREDENTIALS, [shipmentUuid]);
    expect(pdf.equals(pdfSample)).toBe(true);
    wza.destroy();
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
      adapter.getExistingOrderShipments(CREDENTIALS, "cf-1"),
    ).rejects.toBeInstanceOf(AllegroAuthorizationError);
    adapter.destroy();
  });
});
