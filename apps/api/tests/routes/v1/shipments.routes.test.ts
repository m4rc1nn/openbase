import { describe, it, expect, vi } from "vitest";
import { Readable } from "node:stream";
import type { ShipmentsService } from "../../../src/services/shipments.service";
import {
  ConflictError,
  NotFoundError,
} from "../../../src/lib/errors/domain-errors";
import { createJwtTestContext } from "./test-helpers";

const ORDER_ID = "550e8400-e29b-41d4-a716-446655440020";
const COURIER_ID = "550e8400-e29b-41d4-a716-446655440030";
const DISPATCH_ID = "550e8400-e29b-41d4-a716-446655440040";

describe("Shipments /api/v1/shipments routes", () => {
  it("requires Idempotency-Key header, returns 202 Accepted, and exposes dispatch status", async () => {
    const ctx = await createJwtTestContext();
    const service: ShipmentsService = {
      dispatchShipment: vi.fn().mockResolvedValue({
        dispatchId: DISPATCH_ID,
        orderId: ORDER_ID,
        courierIntegrationId: COURIER_ID,
        idempotencyKey: "ship-req-1",
        status: "PENDING",
      }),
      getDispatchStatus: vi.fn().mockResolvedValue({
        dispatchId: DISPATCH_ID,
        orderId: ORDER_ID,
        status: "PROCESSED",
        retryCount: 0,
        lastError: null,
        processedAt: "2026-11-26T12:00:05.000Z",
        createdAt: "2026-11-26T12:00:00.000Z",
        shipment: {
          id: "550e8400-e29b-41d4-a716-446655440050",
          externalShipmentId: "inpost-123",
          carrier: "INPOST",
          trackingNumber: "TRK-123",
          trackingUrl: "https://inpost.pl/TRK-123",
          status: "CREATED",
          labelFormat: "PDF",
          labelSizeBytes: 13,
        },
      }),
      getShipmentLabel: vi.fn().mockResolvedValue({
        stream: Readable.from(Buffer.from("%PDF-1.4 test")),
        contentType: "application/pdf",
        contentLength: 13,
        filename: `label-${ORDER_ID}.pdf`,
      }),
      getTrackingStatus: vi.fn().mockResolvedValue({
        orderId: ORDER_ID,
        shipmentId: "inpost-123",
        carrier: "INPOST",
        tracking: {
          trackingNumber: "TRK-123",
          status: "DISPATCHED",
          timestamp: "2026-11-26T12:00:00.000Z",
          isDelivered: false,
        },
      }),
    };

    const app = await ctx.createApp({ shipments: service });
    const token = await ctx.signUserToken({
      scopes: ["shipments:create", "shipments:read"],
    });

    const missingIdem = await app.inject({
      method: "POST",
      url: "/api/v1/shipments",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        orderId: ORDER_ID,
        courierIntegrationId: COURIER_ID,
        package: { weight: 1.5 },
      },
    });
    expect(missingIdem.statusCode).toBe(400);

    const accepted = await app.inject({
      method: "POST",
      url: "/api/v1/shipments",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "ship-req-1",
      },
      payload: {
        orderId: ORDER_ID,
        courierIntegrationId: COURIER_ID,
        package: { weight: 1.5, width: 200, height: 100, length: 300 },
      },
    });
    expect(accepted.statusCode).toBe(202);
    expect(accepted.json().status).toBe("PENDING");
    expect(accepted.json().dispatchId).toBe(DISPATCH_ID);

    const statusRes = await app.inject({
      method: "GET",
      url: `/api/v1/shipments/dispatches/${DISPATCH_ID}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().status).toBe("PROCESSED");
    expect(statusRes.json().shipment.trackingNumber).toBe("TRK-123");

    const labelRes = await app.inject({
      method: "GET",
      url: `/api/v1/shipments/${ORDER_ID}/label`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(labelRes.statusCode).toBe(200);
    expect(labelRes.headers["content-type"]).toContain("application/pdf");
    expect(labelRes.headers["content-disposition"]).toContain(
      `attachment; filename="label-${ORDER_ID}.pdf"`,
    );
    expect(labelRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(labelRes.body).toBe("%PDF-1.4 test");

    const trackingRes = await app.inject({
      method: "GET",
      url: `/api/v1/shipments/${ORDER_ID}/tracking`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(trackingRes.statusCode).toBe(200);
    expect(trackingRes.json().tracking.trackingNumber).toBe("TRK-123");

    await app.close();
  });

  it("returns 409 Conflict on Idempotency-Key payload mismatch and 404 when label is missing or cross-tenant", async () => {
    const ctx = await createJwtTestContext();
    const service: ShipmentsService = {
      dispatchShipment: vi
        .fn()
        .mockRejectedValue(
          new ConflictError(
            "Idempotency-Key 'dup-key' was already used with a different payload.",
          ),
        ),
      getDispatchStatus: vi.fn(),
      getShipmentLabel: vi
        .fn()
        .mockRejectedValue(
          new NotFoundError("No shipping label found for order."),
        ),
      getTrackingStatus: vi.fn(),
    };
    const app = await ctx.createApp({ shipments: service });
    const token = await ctx.signUserToken({
      scopes: ["shipments:create", "shipments:read"],
    });

    const res = await app.inject({
      method: "POST",
      url: "/api/v1/shipments",
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "dup-key",
      },
      payload: {
        orderId: ORDER_ID,
        courierIntegrationId: COURIER_ID,
        package: { weight: 2.0 },
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().type).toBe("urn:problem-type:conflict");

    const missingLabelRes = await app.inject({
      method: "GET",
      url: `/api/v1/shipments/${ORDER_ID}/label`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(missingLabelRes.statusCode).toBe(404);
    expect(missingLabelRes.json().type).toBe("urn:problem-type:not-found");

    await app.close();
  });
});
