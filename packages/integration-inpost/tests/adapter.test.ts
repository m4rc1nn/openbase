import { describe, it, expect } from "vitest";
import { LabelFormat } from "@openbase/contracts";
import { isRecord } from "@openbase/integrations-core";
import { InPostCourierAdapter } from "../src/adapter";
import pointsFixture from "./fixtures/points.json" with { type: "json" };
import shipmentFixture from "./fixtures/shipment.json" with { type: "json" };
import trackingFixture from "./fixtures/tracking.json" with { type: "json" };

describe("InPostCourierAdapter (Fixture Replay)", () => {
  const credentials = {
    token: "mock-inpost-bearer-token",
    organizationId: "12345",
    baseUrl: "https://api-shipx.mock",
  };

  it("validates credentials properly", async () => {
    const adapter = new InPostCourierAdapter();
    expect(await adapter.validateCredentials(credentials)).toBe(true);
    expect(await adapter.validateCredentials({ token: "only-token" })).toBe(
      false,
    );
  });

  it("fails gracefully with TypeBox validation error when points response is malformed", async () => {
    const mockFetcher: typeof fetch = async () => {
      return new Response(
        JSON.stringify({ items: [{ invalid: "point" }], count: 1 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const adapter = new InPostCourierAdapter({ fetcher: mockFetcher });
    await expect(
      adapter.searchPickupPoints(credentials, { countryCode: "PL" }),
    ).rejects.toThrow("Validation failed for InPost points response");
  });

  it("searches and maps InPost APM pickup points", async () => {
    const mockFetcher: typeof fetch = async (url) => {
      if (url.toString().includes("/v1/points")) {
        return new Response(JSON.stringify(pointsFixture), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new InPostCourierAdapter({ fetcher: mockFetcher });
    const points = await adapter.searchPickupPoints(credentials, {
      countryCode: "PL",
      query: "WAW01M",
    });

    expect(points).toHaveLength(1);
    const point = points[0];
    expect(point).toBeDefined();
    if (!point) return;

    expect(point.id).toBe("WAW01M");
    expect(point.type).toBe("LOCKER");
    expect(point.address.city).toBe("Warszawa");
    expect(point.address.postalCode).toBe("00-850");
    expect(point.latitude).toBe(52.2319);
    expect(point.longitude).toBe(20.9854);
  });

  it("creates Paczkomaty shipment and fetches waybill PDF label", async () => {
    let capturedShipmentPayload: string | undefined;

    const mockFetcher: typeof fetch = async (url, init) => {
      const urlStr = url.toString();
      if (urlStr.includes("/shipments/100234/label")) {
        return new Response(Buffer.from("%PDF-1.4 Mock Label File"), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }
      if (urlStr.includes("/v1/organizations/12345/shipments")) {
        if (typeof init?.body === "string") {
          capturedShipmentPayload = init.body;
        }
        return new Response(JSON.stringify(shipmentFixture), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new InPostCourierAdapter({ fetcher: mockFetcher });
    const result = await adapter.createShipment(credentials, {
      orderId: "018d4d7a-1234-7000-8000-000000000001",
      reference: "#10038",
      sender: {
        name: "Magazyn Centralny",
        street: "Magazynowa",
        buildingNumber: "1",
        postalCode: "01-001",
        city: "Warszawa",
        countryCode: "PL",
        email: "magazyn@example.com",
        phoneNumber: "+48111222333",
      },
      receiver: {
        name: "Jan Kowalski",
        street: "Prosta",
        buildingNumber: "10",
        postalCode: "00-850",
        city: "Warszawa",
        countryCode: "PL",
        pickupPointId: "WAW01M",
        email: "jan@example.com",
        phoneNumber: "+48500600700",
      },
      packages: [
        {
          weightKg: 2.5,
          dimensions: { lengthCm: 30, widthCm: 20, heightCm: 15 },
        },
      ],
      insuranceAmount: 200,
      codAmount: 0,
    });

    expect(capturedShipmentPayload).toBeDefined();
    if (!capturedShipmentPayload) return;

    const parsedPayload: unknown = JSON.parse(capturedShipmentPayload);
    expect(isRecord(parsedPayload)).toBe(true);
    if (
      isRecord(parsedPayload) &&
      isRecord(parsedPayload.custom_attributes) &&
      Array.isArray(parsedPayload.parcels) &&
      parsedPayload.parcels[0] &&
      isRecord(parsedPayload.parcels[0])
    ) {
      expect(parsedPayload.reference).toBe("#10038");
      expect(parsedPayload.service).toBe("inpost_locker_standard");
      expect(parsedPayload.custom_attributes.target_point).toBe("WAW01M");
      expect(parsedPayload.parcels[0].template).toBe("medium");
    }

    expect(result.shipmentId).toBe("100234");
    expect(result.trackingNumber).toBe("628000123456789012345678");
    expect(result.labelFormat).toBe(LabelFormat.PDF);
  });

  it("retrieves tracking status and maps delivered event correctly", async () => {
    const mockFetcher: typeof fetch = async (url) => {
      if (url.toString().includes("/v1/tracking/628000123456789012345678")) {
        return new Response(JSON.stringify(trackingFixture), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new InPostCourierAdapter({ fetcher: mockFetcher });
    const tracking = await adapter.getTrackingStatus(
      credentials,
      "628000123456789012345678",
    );

    expect(tracking.trackingNumber).toBe("628000123456789012345678");
    expect(tracking.status).toBe("delivered");
    expect(tracking.isDelivered).toBe(true);
    expect(tracking.statusDescription).toBe(
      "Przesyłka odebrana przez odbiorcę w Paczkomacie",
    );
  });
});
