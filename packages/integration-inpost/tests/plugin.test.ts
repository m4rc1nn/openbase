import { describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { isContractValue, ProviderManifestSchema } from "@openbase/contracts";
import {
  IntegrationAuthenticationError,
  IntegrationNotFoundError,
  IntegrationRateLimitError,
  IntegrationRegistry,
} from "@openbase/integrations-core";
import {
  INPOST_COURIER_MANIFEST,
  InPostBaseClient,
  InPostTrackingClient,
  registerInPostPlugins,
} from "../src/index";

describe("InPost plugin and unified errors", () => {
  it("exposes a contract-valid manifest and registers in IntegrationRegistry", () => {
    expect(
      isContractValue(ProviderManifestSchema, INPOST_COURIER_MANIFEST),
    ).toBe(true);

    const registry = new IntegrationRegistry();
    registerInPostPlugins(registry);

    const plugin = registry.getPlugin("INPOST");
    expect(plugin).toBeDefined();
    expect(registry.getCourier("INPOST")).toBeDefined();

    const rawBody = JSON.stringify({
      event: "shipment_confirmed",
      payload: { shipment_id: 42, tracking_number: "6200000000123456" },
    });
    const secret = "inpost-secret";
    const signature = createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    expect(
      plugin?.webhooks?.verifySignature({
        rawBody,
        headers: { "x-inpost-signature": signature },
        secret,
      }),
    ).toBe(true);

    expect(
      plugin?.webhooks?.classifyWebhookEvent({
        eventType: "shipment_confirmed",
        payload: {
          payload: { shipment_id: 42, tracking_number: "6200000000123456" },
        },
      }),
    ).toEqual({
      kind: "UPDATE_TRACKING",
      shipmentId: "42",
      trackingNumber: "6200000000123456",
    });

    registry.clear();
  });

  it("throws typed IntegrationError subclasses for 401, 404, and 429 responses", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("unauthorized", {
          status: 401,
          statusText: "Unauthorized",
        }),
      )
      .mockResolvedValueOnce(
        new Response("not found", { status: 404, statusText: "Not Found" }),
      )
      .mockResolvedValueOnce(
        new Response("rate limited", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { "retry-after": "0" },
        }),
      )
      .mockResolvedValueOnce(
        new Response("still rate limited", {
          status: 429,
          statusText: "Too Many Requests",
          headers: { "retry-after": "0" },
        }),
      );

    const base = new InPostBaseClient({
      token: "tok",
      organizationId: "org-1",
      fetcher,
    });
    // Disable auto-retry so 429 surfaces immediately on single attempt
    const noRetryBase = new InPostBaseClient({
      token: "tok",
      organizationId: "org-1",
      fetcher,
      rateLimiter: base.rateLimiter,
    });
    const tracking = new InPostTrackingClient(noRetryBase);

    await expect(tracking.getTracking("123")).rejects.toBeInstanceOf(
      IntegrationAuthenticationError,
    );
    await expect(tracking.getTracking("123")).rejects.toBeInstanceOf(
      IntegrationNotFoundError,
    );
    await expect(tracking.getTracking("123")).rejects.toBeInstanceOf(
      IntegrationRateLimitError,
    );

    noRetryBase.destroy();
    base.destroy();
  });
});
