import { describe, expect, it, vi } from "vitest";
import { IntegrationRegistry } from "@openbase/integrations-core";
import { createErliMarketplacePlugin, registerErliPlugins } from "../src/index";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Erli Plugin, Webhooks & MarketplaceExtras", () => {
  it("registers ERLI plugin, verifies Bearer webhook tokens, and classifies events", () => {
    const registry = new IntegrationRegistry();
    registerErliPlugins(registry);

    const plugin = registry.getPlugin("ERLI");
    expect(plugin).toBeDefined();
    expect(plugin?.manifest.id).toBe("ERLI");
    expect(plugin?.resolveBaseUrl?.({}, { sandbox: true })).toBe(
      "https://sandbox.erli.dev/svc/shop-api",
    );
    expect(
      plugin?.enrichRuntimeCredentials?.({}, { overrideFrozenStock: false }),
    ).toEqual({ overrideFrozenStock: false });
    expect(
      plugin?.enrichRuntimeCredentials?.({ overrideFrozenStock: false }, {}),
    ).toEqual({ overrideFrozenStock: false });
    expect(
      plugin?.enrichRuntimeCredentials?.(
        { overrideFrozenStock: false },
        { overrideFrozenStock: true },
      ),
    ).toEqual({ overrideFrozenStock: true });
    expect(plugin?.enrichRuntimeCredentials?.({}, {})).toEqual({
      overrideFrozenStock: true,
    });

    const webhooks = plugin?.webhooks;
    expect(webhooks).toBeDefined();
    if (!webhooks) return;

    const rawBody = JSON.stringify({ id: "123456x0001", status: "purchased" });
    expect(
      webhooks.verifySignature({
        rawBody,
        headers: { authorization: "Bearer my-hook-secret" },
        secret: "my-hook-secret",
      }),
    ).toBe(true);
    expect(
      webhooks.verifySignature({
        rawBody,
        headers: { authorization: "Bearer wrong-secret" },
        secret: "my-hook-secret",
      }),
    ).toBe(false);
    expect(
      webhooks.verifySignature({
        rawBody,
        headers: {},
        secret: "my-hook-secret",
      }),
    ).toBe(false);

    const orderMeta = webhooks.extractEventMetadata(
      { id: "123456x0001", status: "purchased" },
      rawBody,
    );
    expect(orderMeta.eventType).toBe("orderStatusChanged");
    expect(
      webhooks.classifyWebhookEvent({
        eventType: orderMeta.eventType,
        payload: { id: "123456x0001", status: "purchased" },
      }),
    ).toEqual({
      kind: "SYNC_ORDER",
      externalOrderId: "123456x0001",
    });

    const offerAction = webhooks.classifyWebhookEvent({
      eventType: "productsNeedSync",
      payload: { externalProductIds: ["EXT-1", "EXT-2"] },
    });
    expect(offerAction).toEqual({ kind: "SYNC_OFFER" });
  });

  it("supports fetchChangedOrderIds via /orders/changes/_search and mark-read", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const body = init?.body
        ? (JSON.parse(String(init.body)) as unknown)
        : null;
      calls.push({ url, body });
      if (url.endsWith("/orders/changes/mark-read")) {
        return new Response(null, { status: 202 });
      }
      return jsonResponse([
        {
          id: "65f100000000000000000001",
          type: "orderCreated",
          payload: { id: "123456x0001" },
        },
        {
          id: "65f100000000000000000002",
          type: "orderStatusChanged",
          payload: { id: "123456x0001" },
        },
      ]);
    });

    const plugin = createErliMarketplacePlugin({ fetcher });
    const result = await plugin.marketplaceExtras?.fetchChangedOrderIds?.(
      { apiKey: "erli-key" },
      "65f000000000000000000000",
    );

    expect(calls[0]?.url).toBe(
      "https://erli.pl/svc/shop-api/orders/changes/mark-read",
    );
    expect(calls[0]?.body).toEqual({
      lastMessageId: "65f000000000000000000000",
    });
    expect(calls[1]?.url).toBe(
      "https://erli.pl/svc/shop-api/orders/changes/_search",
    );
    expect(result).toEqual({
      orderIds: ["123456x0001"],
      nextCursor: "65f100000000000000000002",
    });
    plugin.destroy?.();
  });

  it("registers ERLI_SHIPPING bound courier plugin with expected manifest and capabilities", () => {
    const registry = new IntegrationRegistry();
    registerErliPlugins(registry);

    const shippingPlugin = registry.getPlugin("ERLI_SHIPPING");
    expect(shippingPlugin).toBeDefined();
    expect(shippingPlugin?.manifest).toMatchObject({
      id: "ERLI_SHIPPING",
      displayName: "Przesyłki z ERLI",
      type: "COURIER",
      bindingMode: "MARKETPLACE_BOUND",
      requiredParentProvider: "ERLI",
      inheritsParentCredentials: true,
      maxActivePerParent: 1,
    });
    expect(shippingPlugin?.manifest.capabilities).toMatchObject({
      supportsLabelDownload: true,
      supportsDeliveryProposals: false,
      supportsProtocolPdf: true,
      supportsPickupScheduling: false,
      supportsMultiPackage: true,
    });
    expect(
      shippingPlugin?.manifest.fields.some((f) => f.key === "sandbox"),
    ).toBe(false);
    expect(
      shippingPlugin?.validateCredentials({ mode: "LINKED_MARKETPLACE" }).valid,
    ).toBe(true);
    expect(
      shippingPlugin?.validateConfig?.({
        defaultPostingPointId: "123",
        additionalInformationTemplate: "Order {{orderNumber}}",
      }).valid,
    ).toBe(true);
    expect(shippingPlugin?.courierExtras?.isNativeShipmentId?.("42")).toBe(
      true,
    );
    expect(shippingPlugin?.courierExtras?.isNativeShipmentId?.("abc")).toBe(
      false,
    );
    expect(shippingPlugin?.courierExtras?.createBoundShipments).toBeDefined();
    expect(shippingPlugin?.courierExtras?.downloadLabelBuffers).toBeDefined();
    expect(shippingPlugin?.courierExtras?.getBatchParcelTracking).toBeDefined();
    expect(shippingPlugin?.courierExtras?.downloadProtocolPdf).toBeDefined();
    registry.getPlugin("ERLI")?.destroy?.();
    shippingPlugin?.destroy?.();
  });
});
