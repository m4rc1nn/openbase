import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { isContractValue, ProviderManifestSchema } from "@openbase/contracts";
import {
  IntegrationApiError,
  IntegrationAuthenticationError,
  IntegrationAuthorizationError,
  IntegrationError,
  IntegrationRegistry,
} from "@openbase/integrations-core";
import {
  AllegroApiError,
  AllegroAuthenticationError,
  AllegroAuthorizationError,
  ALLEGRO_MARKETPLACE_MANIFEST,
  ALLEGRO_WZA_COURIER_MANIFEST,
  mapAllegroDeliveryProposals,
  registerAllegroPlugins,
} from "../src/index";

describe("Allegro plugins and unified errors", () => {
  it("exposes contract-valid manifests and registers both plugins", () => {
    expect(
      isContractValue(ProviderManifestSchema, ALLEGRO_MARKETPLACE_MANIFEST),
    ).toBe(true);
    expect(
      isContractValue(ProviderManifestSchema, ALLEGRO_WZA_COURIER_MANIFEST),
    ).toBe(true);

    const registry = new IntegrationRegistry();
    registerAllegroPlugins(registry);

    expect(registry.getPlugin("ALLEGRO")).toBeDefined();
    expect(registry.getPlugin("ALLEGRO_WZA")).toBeDefined();
    expect(registry.getMarketplace("ALLEGRO")).toBeDefined();
    expect(registry.getCourier("ALLEGRO_WZA")).toBeDefined();
    registry.clear();
  });

  it("extends unified IntegrationError subclasses", () => {
    const authErr = new AllegroAuthenticationError("getOrders", "expired");
    expect(authErr).toBeInstanceOf(IntegrationAuthenticationError);
    expect(authErr).toBeInstanceOf(IntegrationError);
    expect(authErr.provider).toBe("ALLEGRO");
    expect(authErr.status).toBe(401);
    expect(authErr.retryable).toBe(false);

    const authzErr = new AllegroAuthorizationError(
      "createShipment",
      "no scope",
    );
    expect(authzErr).toBeInstanceOf(IntegrationAuthorizationError);
    expect(authzErr.status).toBe(403);

    const apiErr = new AllegroApiError(
      "sync",
      502,
      "Bad Gateway",
      "upstream down",
    );
    expect(apiErr).toBeInstanceOf(IntegrationApiError);
    expect(apiErr.retryable).toBe(true);
  });

  it("builds production and sandbox offer URLs and verifies/classifies webhooks", () => {
    const registry = new IntegrationRegistry();
    registerAllegroPlugins(registry);
    const plugin = registry.getPlugin("ALLEGRO");
    expect(plugin).toBeDefined();

    expect(
      plugin?.marketplaceExtras?.buildOfferExternalUrl?.(
        { sandbox: false },
        "12345",
      ),
    ).toBe("https://allegro.pl/oferta/12345");
    expect(
      plugin?.marketplaceExtras?.buildOfferExternalUrl?.(
        { sandbox: true },
        "12345",
      ),
    ).toBe("https://allegro.pl.allegrosandbox.pl/oferta/12345");

    const rawBody = JSON.stringify({
      id: "evt-1",
      type: "READY_FOR_PROCESSING",
      order: { checkoutForm: { id: "cf-99" } },
    });
    const secret = "webhook-secret";
    const signature = createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    expect(
      plugin?.webhooks?.verifySignature({
        rawBody,
        headers: { "x-allegro-signature": signature },
        secret,
      }),
    ).toBe(true);

    expect(
      plugin?.webhooks?.classifyWebhookEvent({
        eventType: "READY_FOR_PROCESSING",
        payload: { order: { checkoutForm: { id: "cf-99" } } },
      }),
    ).toEqual({
      kind: "SYNC_ORDER",
      externalOrderId: "cf-99",
    });

    registry.clear();
  });

  it("maps raw Allegro delivery proposals into canonical courier proposals", () => {
    const mapped = mapAllegroDeliveryProposals({
      suggestedInput: {
        deliveryMethodId: "dm-1",
        credentialsId: "cred-1",
        cashOnDelivery: { amount: "99.50", currency: "PLN" },
        insurance: null,
        additionalServices: ["SMS"],
        additionalProperties: { key: "val" },
      },
      deliveryOptions: [
        {
          id: { deliveryMethodId: "dm-1", credentialsId: "cred-1" },
          name: "Allegro Kurier DPD",
          carrierId: "DPD",
          owner: "ALLEGRO",
          packageTypes: ["PACKAGE"],
          additionalServices: [{ id: "SMS", name: "SMS", description: null }],
          additionalProperties: [
            {
              id: "prop-1",
              name: "Note",
              description: null,
              required: false,
              options: ["A"],
            },
          ],
          cashOnDelivery: {
            limit: { amount: 1000, currency: "PLN" },
            forceRequireIban: true,
          },
          insurance: {
            limit: { amount: 5000, currency: "PLN" },
          },
        },
      ],
    });

    expect(mapped.supportsMultiPackage).toBe(true);
    expect(mapped.suggestedInput.cashOnDelivery).toEqual({
      amount: "99.50",
      currency: "PLN",
    });
    expect(mapped.deliveryOptions[0]?.cashOnDeliveryLimit).toEqual({
      amount: "1000",
      currency: "PLN",
    });
    expect(mapped.deliveryOptions[0]?.forceRequireIban).toBe(true);
  });
});
