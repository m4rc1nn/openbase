import { createHash, timingSafeEqual } from "node:crypto";
import {
  CoreIntegrationProvider,
  CourierBindingMode,
  IntegrationType,
  LabelFormat,
  PROVIDER_BASE_URLS,
  validateErliConfig,
  validateErliCredentials,
  validateErliShippingConfig,
  validateErliShippingCredentials,
  type IntegrationConfig,
  type ProviderManifest,
} from "@openbase/contracts";
import {
  isRecord,
  type IntegrationPlugin,
  type IntegrationRegistry,
  type WebhookAction,
  type WebhookProviderCapability,
} from "@openbase/integrations-core";
import { ErliMarketplaceAdapter } from "./adapter";
import { isErliParcelId } from "./schemas/index";
import { ErliShippingCourierAdapter } from "./shipping-adapter";

const ERLI_URLS = PROVIDER_BASE_URLS[CoreIntegrationProvider.ERLI];

function readTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveErliBaseUrl(
  credentials: Readonly<Record<string, unknown>>,
  config?: IntegrationConfig | null,
): string | undefined {
  const explicit = readTrimmedString(credentials["baseUrl"]);
  if (explicit) {
    return explicit;
  }
  if (config?.sandbox === true) {
    return ERLI_URLS.sandbox;
  }
  return undefined;
}

function readHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const lowerTarget = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lowerTarget) {
      continue;
    }
    if (typeof value === "string") {
      return value.trim();
    }
    if (Array.isArray(value) && typeof value[0] === "string") {
      return value[0].trim();
    }
  }
  return undefined;
}

function safeEqualTokens(expected: string, actual: string): boolean {
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  const actualDigest = createHash("sha256").update(actual, "utf8").digest();
  return (
    expected.length === actual.length &&
    timingSafeEqual(expectedDigest, actualDigest)
  );
}

function classifyErliWebhookEvent(event: {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}): WebhookAction {
  const normalizedType = event.eventType.trim().toLowerCase();

  if (
    normalizedType === "productsneedsync" ||
    Array.isArray(event.payload["externalProductIds"])
  ) {
    return {
      kind: "SYNC_OFFER",
    };
  }

  const orderId = readTrimmedString(event.payload["id"]);
  if (
    normalizedType === "ordercreated" ||
    normalizedType === "orderstatuschanged" ||
    normalizedType === "ordersellerstatuschanged" ||
    (orderId !== undefined && typeof event.payload["status"] === "string")
  ) {
    return {
      kind: "SYNC_ORDER",
      ...(orderId !== undefined ? { externalOrderId: orderId } : {}),
    };
  }

  return {
    kind: "IGNORE",
    reason: `Unhandled Erli webhook event type '${event.eventType}'.`,
  };
}

export function createErliWebhookCapability(): WebhookProviderCapability {
  return {
    signatureHeaders: ["authorization"],
    verifySignature: ({ headers, secret }) => {
      const authHeader = readHeaderValue(headers, "authorization");
      if (!authHeader) {
        return false;
      }
      const match = /^Bearer\s+(.+)$/i.exec(authHeader);
      if (!match || !match[1]) {
        return false;
      }
      return safeEqualTokens(secret.trim(), match[1].trim());
    },
    extractEventMetadata: (payload, rawBody) => {
      const rawType =
        readTrimmedString(payload["hookName"]) ??
        readTrimmedString(payload["type"]) ??
        readTrimmedString(payload["eventType"]);

      let inferredType = rawType;
      if (!inferredType) {
        if (Array.isArray(payload["externalProductIds"])) {
          inferredType = "productsNeedSync";
        } else if (
          readTrimmedString(payload["id"]) &&
          typeof payload["status"] === "string"
        ) {
          inferredType = "orderStatusChanged";
        } else {
          inferredType = "unknown";
        }
      }

      const explicitId =
        readTrimmedString(payload["eventId"]) ??
        readTrimmedString(payload["messageId"]);
      const rawBuffer =
        typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;
      const bodyHash = createHash("sha256").update(rawBuffer).digest("hex");

      return {
        externalEventId: explicitId ?? bodyHash,
        eventType: inferredType,
      };
    },
    classifyWebhookEvent: classifyErliWebhookEvent,
  };
}

export const ERLI_MARKETPLACE_MANIFEST: ProviderManifest = {
  id: CoreIntegrationProvider.ERLI,
  displayName: "Erli Marketplace",
  type: IntegrationType.MARKETPLACE,
  bindingMode: null,
  defaultBaseUrls: ERLI_URLS,
  auth: {
    modes: ["manual"],
  },
  capabilities: {
    supportsOrderSync: true,
    supportsOfferSync: true,
    supportsInventorySync: true,
    supportsOrderStatusPush: true,
    supportsWebhooks: true,
  },
  fields: [
    {
      key: "apiKey",
      target: "credentials",
      kind: "password",
      label: "Erli API Key",
      labelKey: "fields.erliApiKey.label",
      description:
        "Generated in Erli Seller Panel under Metoda integracji -> Własna integracja po API.",
      descriptionKey: "fields.erliApiKey.description",
      required: true,
      secret: true,
    },
    {
      key: "overrideFrozenStock",
      target: "config",
      kind: "boolean",
      label: "Overwrite manually locked stock on Erli",
      labelKey: "fields.erliOverrideFrozenStock.label",
      description:
        "When enabled, OpenBase updates stock even if the offer stock was manually edited in Erli.",
      descriptionKey: "fields.erliOverrideFrozenStock.description",
      advanced: true,
      defaultValue: true,
    },
    {
      key: "sandbox",
      target: "config",
      kind: "boolean",
      label: "Use Erli Sandbox",
      labelKey: "fields.erliSandbox.label",
      description: "Connect to sandbox.erli.dev/svc/shop-api for testing.",
      descriptionKey: "fields.erliSandbox.description",
      advanced: true,
      defaultValue: false,
    },
    {
      key: "webhookSecret",
      target: "credentials",
      kind: "password",
      label: "Webhook Bearer Token",
      labelKey: "fields.webhookSecret.label",
      required: false,
      secret: true,
      advanced: true,
    },
    {
      key: "baseUrl",
      target: "credentials",
      kind: "text",
      label: "API Base URL Override",
      labelKey: "fields.baseUrl.label",
      required: false,
      advanced: true,
      placeholder: ERLI_URLS.production,
    },
  ],
};

export function createErliMarketplacePlugin(options?: {
  readonly fetcher?: typeof fetch;
}): IntegrationPlugin {
  const adapter = new ErliMarketplaceAdapter(
    options?.fetcher ? { fetcher: options.fetcher } : undefined,
  );

  return {
    manifest: ERLI_MARKETPLACE_MANIFEST,
    validateCredentials: (credentials) => validateErliCredentials(credentials),
    validateConfig: (config) => validateErliConfig(config),
    resolveBaseUrl: resolveErliBaseUrl,
    enrichRuntimeCredentials: (credentials, config) => {
      const configOverride =
        isRecord(config) && typeof config["overrideFrozenStock"] === "boolean"
          ? config["overrideFrozenStock"]
          : undefined;
      const credentialOverride =
        typeof credentials["overrideFrozenStock"] === "boolean"
          ? credentials["overrideFrozenStock"]
          : undefined;
      return {
        overrideFrozenStock: configOverride ?? credentialOverride ?? true,
      };
    },
    marketplaceAdapter: adapter,
    webhooks: createErliWebhookCapability(),
    marketplaceExtras: {
      buildOfferExternalUrl: () => null,
      fetchOrderById: (credentials, externalOrderId) =>
        adapter.fetchOrderById(credentials, externalOrderId),
      getExistingOrderShipments: (credentials, externalOrderId) =>
        adapter.getExistingOrderShipments(credentials, externalOrderId),
      fetchChangedOrderIds: async (credentials, sinceCursor) => {
        if (sinceCursor && sinceCursor.trim().length > 0) {
          await adapter.markOrderChangesRead(credentials, sinceCursor.trim());
        }
        const changes = await adapter.fetchOrderChanges(credentials);
        const orderIds = new Set<string>();
        let nextCursor: string | undefined;
        for (const change of changes) {
          nextCursor = change.id;
          const payloadId = readTrimmedString(change.payload["id"]);
          if (payloadId) {
            orderIds.add(payloadId);
          }
        }
        return {
          orderIds: Array.from(orderIds),
          ...(nextCursor ? { nextCursor } : {}),
        };
      },
    },
    destroy: () => adapter.destroy(),
  };
}

export const ERLI_SHIPPING_COURIER_MANIFEST: ProviderManifest = {
  id: CoreIntegrationProvider.ERLI_SHIPPING,
  displayName: "Przesyłki z ERLI",
  type: IntegrationType.COURIER,
  bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
  requiredParentProvider: CoreIntegrationProvider.ERLI,
  inheritsParentCredentials: true,
  maxActivePerParent: 1,
  defaultBaseUrls: ERLI_URLS,
  auth: {
    modes: ["manual"],
  },
  capabilities: {
    supportsLabelDownload: true,
    supportsDeliveryProposals: false,
    supportsProtocolPdf: true,
    supportsPickupScheduling: false,
    supportsMultiPackage: true,
    supportedLabelFormats: [LabelFormat.PDF],
  },
  fields: [
    {
      key: "parentIntegrationId",
      target: "parentIntegrationId",
      kind: "parent-integration",
      label: "Linked Erli Marketplace",
      labelKey: "fields.parentIntegrationId.label",
      required: true,
      parentProvider: CoreIntegrationProvider.ERLI,
    },
    {
      key: "defaultPostingPointId",
      target: "config",
      kind: "text",
      label: "Default Posting Point ID",
      labelKey: "fields.erliDefaultPostingPointId.label",
      description:
        "Optional. Leave blank to use the default posting point configured in your Erli Seller Panel.",
      descriptionKey: "fields.erliDefaultPostingPointId.description",
      required: false,
      placeholder: "1234",
    },
    {
      key: "additionalInformationTemplate",
      target: "config",
      kind: "text",
      label: "Label Note Template",
      labelKey: "fields.erliAdditionalInformationTemplate.label",
      description:
        "Optional note printed on the shipping label (supports {{orderNumber}}).",
      descriptionKey: "fields.erliAdditionalInformationTemplate.description",
      required: false,
      advanced: true,
      placeholder: "{{orderNumber}}",
    },
    {
      key: "sandbox",
      target: "config",
      kind: "boolean",
      label: "Use Erli Sandbox",
      labelKey: "fields.erliSandbox.label",
      description: "Connect to sandbox.erli.dev/svc/shop-api for testing.",
      descriptionKey: "fields.erliSandbox.description",
      advanced: true,
      defaultValue: false,
    },
  ],
};

export function createErliShippingCourierPlugin(options?: {
  readonly fetcher?: typeof fetch;
  readonly pollAttempts?: number;
  readonly pollDelayMs?: number;
}): IntegrationPlugin {
  const adapter = new ErliShippingCourierAdapter(options);

  return {
    manifest: ERLI_SHIPPING_COURIER_MANIFEST,
    validateCredentials: (credentials) =>
      validateErliShippingCredentials(credentials),
    validateConfig: (config) => validateErliShippingConfig(config),
    resolveBaseUrl: resolveErliBaseUrl,
    courierAdapter: adapter,
    courierExtras: {
      isNativeShipmentId: isErliParcelId,
      downloadLabelBuffers: (credentials, shipmentIds) =>
        adapter.downloadLabelBuffers(credentials, shipmentIds),
      downloadBatchLabels: async (credentials, shipmentIds) => {
        const result = await adapter.downloadLabel(
          credentials,
          shipmentIds[0] ?? "",
        );
        return result;
      },
      createBoundShipments: (credentials, input) =>
        adapter.createBoundShipments(credentials, input),
      getBatchParcelTracking: (credentials, parcelIds) =>
        adapter.getBatchParcelTracking(credentials, parcelIds),
      downloadProtocolPdf: (credentials, shipmentIds) =>
        adapter.downloadProtocolPdf(credentials, shipmentIds),
    },
    destroy: () => adapter.destroy(),
  };
}

export function registerErliPlugins(
  registry: IntegrationRegistry,
  options?: { readonly fetcher?: typeof fetch },
): void {
  registry.registerPlugin(createErliMarketplacePlugin(options));
  registry.registerPlugin(createErliShippingCourierPlugin(options));
}
