import {
  CoreIntegrationProvider,
  CourierBindingMode,
  IntegrationType,
  LabelFormat,
  PROVIDER_BASE_URLS,
  validateAllegroCredentials,
  validateAllegroWzaConfig,
  validateAllegroWzaCredentials,
  type IntegrationConfig,
  type ProviderManifest,
} from "@openbase/contracts";
import {
  createHmacWebhookCapability,
  isRecord,
  type IntegrationPlugin,
  type IntegrationRegistry,
  type WebhookAction,
} from "@openbase/integrations-core";
import { AllegroMarketplaceAdapter } from "./adapter";
import { extractAllegroPackageWaybills } from "./client/index";
import {
  AllegroOAuthTokenError,
  exchangeAllegroOAuthCode,
  isAllegroTokenExpiringSoon,
  refreshAllegroOAuthToken,
} from "./client/oauth";
import { normalizeExistingAllegroShipment } from "./existing-shipments";
import { isAllegroWzaShipmentUuid } from "./schemas/index";
import { AllegroWzaCourierAdapter } from "./wza-adapter";
import { mapAllegroDeliveryProposals } from "./wza-proposals";

const ALLEGRO_URLS = PROVIDER_BASE_URLS[CoreIntegrationProvider.ALLEGRO];

function readTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveAllegroWebBaseUrl(sandbox: boolean): string {
  return sandbox
    ? "https://allegro.pl.allegrosandbox.pl"
    : "https://allegro.pl";
}

function resolveAllegroBaseUrl(
  credentials: Readonly<Record<string, unknown>>,
  config?: IntegrationConfig | null,
): string | undefined {
  const explicit = readTrimmedString(credentials["baseUrl"]);
  if (explicit) {
    return explicit;
  }
  if (config?.sandbox === true) {
    return ALLEGRO_URLS.sandbox;
  }
  return undefined;
}

function classifyAllegroWebhookEvent(event: {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}): WebhookAction {
  const normalizedType = event.eventType.trim().toUpperCase();
  const orderObj = isRecord(event.payload["order"])
    ? event.payload["order"]
    : undefined;
  const checkoutFormObj =
    orderObj && isRecord(orderObj["checkoutForm"])
      ? orderObj["checkoutForm"]
      : undefined;
  const externalOrderId =
    readTrimmedString(checkoutFormObj?.["id"]) ??
    readTrimmedString(event.payload["checkoutFormId"]) ??
    readTrimmedString(event.payload["orderId"]);

  if (
    normalizedType.includes("ORDER") ||
    normalizedType.includes("CHECKOUT") ||
    normalizedType === "BOUGHT" ||
    normalizedType === "FILLED_IN" ||
    normalizedType === "READY_FOR_PROCESSING" ||
    normalizedType === "BUYER_CANCELLED" ||
    normalizedType === "FULFILLMENT_STATUS_CHANGED"
  ) {
    return {
      kind: "SYNC_ORDER",
      ...(externalOrderId !== undefined ? { externalOrderId } : {}),
    };
  }

  if (normalizedType.includes("OFFER")) {
    const offerObj = isRecord(event.payload["offer"])
      ? event.payload["offer"]
      : undefined;
    const externalOfferId =
      readTrimmedString(offerObj?.["id"]) ??
      readTrimmedString(event.payload["offerId"]);
    return {
      kind: "SYNC_OFFER",
      ...(externalOfferId !== undefined ? { externalOfferId } : {}),
    };
  }

  return {
    kind: "IGNORE",
    reason: `Unhandled Allegro webhook event type '${event.eventType}'.`,
  };
}

export const ALLEGRO_MARKETPLACE_MANIFEST: ProviderManifest = {
  id: CoreIntegrationProvider.ALLEGRO,
  displayName: "Allegro Marketplace",
  type: IntegrationType.MARKETPLACE,
  bindingMode: null,
  defaultBaseUrls: ALLEGRO_URLS,
  auth: {
    modes: ["oauth2", "manual"],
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
      key: "sandbox",
      target: "config",
      kind: "boolean",
      label: "Use Allegro Sandbox",
      labelKey: "fields.allegroSandbox.label",
      description: "Connect to api.allegro.pl.allegrosandbox.pl for testing.",
      descriptionKey: "fields.allegroSandbox.description",
      advanced: true,
      defaultValue: false,
    },
    {
      key: "clientId",
      target: "credentials",
      kind: "text",
      label: "Client ID",
      labelKey: "fields.clientId.label",
      description: "Optional override when server env credentials are not set.",
      descriptionKey: "fields.clientId.description",
      required: false,
      showInModes: ["oauth2", "manual"],
    },
    {
      key: "clientSecret",
      target: "credentials",
      kind: "password",
      label: "Client Secret",
      labelKey: "fields.clientSecret.label",
      description: "Optional override when server env credentials are not set.",
      descriptionKey: "fields.clientSecret.description",
      required: false,
      secret: true,
      showInModes: ["oauth2", "manual"],
    },
    {
      key: "accessToken",
      target: "credentials",
      kind: "password",
      label: "Access Token",
      labelKey: "fields.accessToken.label",
      required: true,
      secret: true,
      showInModes: ["manual"],
    },
    {
      key: "refreshToken",
      target: "credentials",
      kind: "password",
      label: "Refresh Token",
      labelKey: "fields.refreshToken.label",
      required: false,
      secret: true,
      showInModes: ["manual"],
    },
    {
      key: "webhookSecret",
      target: "credentials",
      kind: "password",
      label: "Webhook Signing Secret",
      labelKey: "fields.webhookSecret.label",
      required: false,
      secret: true,
      advanced: true,
      showInModes: ["oauth2", "manual"],
    },
    {
      key: "baseUrl",
      target: "credentials",
      kind: "text",
      label: "API Base URL Override",
      labelKey: "fields.baseUrl.label",
      required: false,
      advanced: true,
      placeholder: ALLEGRO_URLS.production,
      showInModes: ["manual"],
    },
  ],
};

export const ALLEGRO_WZA_COURIER_MANIFEST: ProviderManifest = {
  id: CoreIntegrationProvider.ALLEGRO_WZA,
  displayName: "Wysyłam z Allegro",
  type: IntegrationType.COURIER,
  bindingMode: CourierBindingMode.MARKETPLACE_BOUND,
  requiredParentProvider: CoreIntegrationProvider.ALLEGRO,
  inheritsParentCredentials: true,
  maxActivePerParent: 1,
  defaultBaseUrls: ALLEGRO_URLS,
  auth: {
    modes: ["manual"],
  },
  capabilities: {
    supportsLabelDownload: true,
    supportsDeliveryProposals: true,
    supportsProtocolPdf: true,
    supportsPickupScheduling: true,
    supportsMultiPackage: true,
    supportedLabelFormats: [LabelFormat.PDF],
  },
  fields: [
    {
      key: "parentIntegrationId",
      target: "parentIntegrationId",
      kind: "parent-integration",
      label: "Linked Allegro Marketplace",
      labelKey: "fields.parentIntegrationId.label",
      required: true,
      parentProvider: CoreIntegrationProvider.ALLEGRO,
    },
    {
      key: "senderAddress",
      target: "config",
      kind: "address",
      label: "Sender Address",
      labelKey: "fields.senderAddress.label",
      required: false,
    },
    {
      key: "defaultPickupAddress",
      target: "config",
      kind: "address",
      label: "Default Courier Pickup Address",
      labelKey: "fields.defaultPickupAddress.label",
      required: false,
    },
    {
      key: "codIban",
      target: "config",
      kind: "text",
      label: "COD Payout IBAN",
      labelKey: "fields.codIban.label",
      required: false,
      placeholder: "PL00000000000000000000000000",
    },
    {
      key: "codOwnerName",
      target: "config",
      kind: "text",
      label: "COD Account Owner Name",
      labelKey: "fields.codOwnerName.label",
      required: false,
    },
    {
      key: "wzaCredentialsId",
      target: "config",
      kind: "text",
      label: "Default WzA Credentials ID",
      labelKey: "fields.wzaCredentialsId.label",
      required: false,
      advanced: true,
    },
    {
      key: "textOnLabelTemplate",
      target: "config",
      kind: "text",
      label: "Label Reference Template",
      labelKey: "fields.textOnLabelTemplate.label",
      required: false,
      advanced: true,
      placeholder: "{{orderNumber}}",
    },
    {
      key: "sandbox",
      target: "config",
      kind: "boolean",
      label: "Use Allegro Sandbox",
      labelKey: "fields.allegroSandbox.label",
      description: "Connect to api.allegro.pl.allegrosandbox.pl for testing.",
      descriptionKey: "fields.allegroSandbox.description",
      advanced: true,
      defaultValue: false,
    },
  ],
};

export function createAllegroMarketplacePlugin(options?: {
  readonly fetcher?: typeof fetch;
}): IntegrationPlugin {
  const adapter = new AllegroMarketplaceAdapter(
    options?.fetcher ? { fetcher: options.fetcher } : undefined,
  );

  return {
    manifest: ALLEGRO_MARKETPLACE_MANIFEST,
    validateCredentials: (credentials) =>
      validateAllegroCredentials(credentials),
    resolveBaseUrl: resolveAllegroBaseUrl,
    marketplaceAdapter: adapter,
    oauth: {
      isConfigured: (env) =>
        Boolean(
          readTrimmedString(env["ALLEGRO_CLIENT_ID"]) &&
          readTrimmedString(env["ALLEGRO_CLIENT_SECRET"]),
        ),
      getDefaultRedirectUri: (env) =>
        readTrimmedString(env["ALLEGRO_REDIRECT_URI"]) ?? null,
      resolveClientCredentials: (input) => {
        const clientId =
          readTrimmedString(input.clientId) ??
          readTrimmedString(input.storedClientId) ??
          readTrimmedString(input.env["ALLEGRO_CLIENT_ID"]);
        const clientSecret =
          readTrimmedString(input.clientSecret) ??
          readTrimmedString(input.storedClientSecret) ??
          readTrimmedString(input.env["ALLEGRO_CLIENT_SECRET"]);
        if (!clientId || !clientSecret) {
          return null;
        }
        return { clientId, clientSecret };
      },
      buildAuthorizeUrl: ({ clientId, redirectUri, state, sandbox }) => {
        const url = new URL(
          `${resolveAllegroWebBaseUrl(sandbox)}/auth/oauth/authorize`,
        );
        url.searchParams.set("response_type", "code");
        url.searchParams.set("client_id", clientId);
        url.searchParams.set("redirect_uri", redirectUri);
        url.searchParams.set("state", state);
        return url.toString();
      },
      exchangeAuthorizationCode: ({
        code,
        redirectUri,
        clientId,
        clientSecret,
        sandbox,
        fetcher,
      }) =>
        exchangeAllegroOAuthCode({
          code,
          redirectUri,
          clientId,
          clientSecret,
          authBaseUrl: resolveAllegroWebBaseUrl(sandbox),
          fetcher: fetcher ?? options?.fetcher,
        }),
      refreshAccessToken: ({
        refreshToken,
        clientId,
        clientSecret,
        sandbox,
        fetcher,
      }) =>
        refreshAllegroOAuthToken({
          refreshToken,
          clientId,
          clientSecret,
          authBaseUrl: resolveAllegroWebBaseUrl(sandbox),
          fetcher: fetcher ?? options?.fetcher,
        }),
      isTokenExpiringSoon: (credentials, bufferMs) => {
        const raw = credentials["tokenExpiresAt"];
        const tokenExpiresAt =
          typeof raw === "number" || typeof raw === "string" ? raw : undefined;
        return isAllegroTokenExpiringSoon(tokenExpiresAt, bufferMs);
      },
      isInvalidGrantError: (err) =>
        err instanceof AllegroOAuthTokenError && err.isInvalidGrant,
    },
    webhooks: createHmacWebhookCapability({
      signatureHeaders: ["x-allegro-signature", "x-webhook-signature"],
      classifyWebhookEvent: classifyAllegroWebhookEvent,
    }),
    marketplaceExtras: {
      buildOfferExternalUrl: (config, externalOfferId) => {
        const isSandbox =
          config.sandbox === true ||
          config["environment"] === "SANDBOX" ||
          config["environment"] === "sandbox";
        return `${resolveAllegroWebBaseUrl(isSandbox)}/oferta/${encodeURIComponent(externalOfferId)}`;
      },
      fetchOrderById: (credentials, externalOrderId) =>
        adapter.fetchOrderById(credentials, externalOrderId),
      fetchChangedOrderIds: async (credentials, sinceCursor) => {
        if (!sinceCursor) {
          const stats = await adapter.fetchOrderEventStats(credentials);
          const latestEventId = stats.latestEvent?.id;
          return {
            orderIds: [],
            ...(latestEventId ? { nextCursor: latestEventId } : {}),
            fallbackToFullSync: true,
          };
        }
        const eventsResponse = await adapter.fetchOrderEvents(credentials, {
          from: sinceCursor,
          limit: 100,
        });
        const orderIds = new Set<string>();
        let nextCursor = sinceCursor;
        for (const event of eventsResponse.events) {
          if (event.id) {
            nextCursor = event.id;
          }
          const checkoutFormId = event.order?.checkoutForm?.id;
          if (checkoutFormId && checkoutFormId.trim().length > 0) {
            orderIds.add(checkoutFormId.trim());
          }
        }
        return {
          orderIds: Array.from(orderIds),
          nextCursor,
        };
      },
      getExistingOrderShipments: async (credentials, externalOrderId) => {
        const rawShipments = await adapter.getExistingOrderShipments(
          credentials,
          externalOrderId,
        );
        const normalized = [];
        for (const raw of rawShipments) {
          const entry = normalizeExistingAllegroShipment(raw);
          if (!entry) {
            continue;
          }
          normalized.push({
            shipmentId: entry.externalShipmentId,
            waybill: entry.waybill,
            carrierId: entry.carrier,
            nativeShipmentId: entry.wzaShipmentUuid,
            ...(raw.createdAt ? { createdAt: raw.createdAt } : {}),
          });
        }
        return normalized;
      },
    },
    destroy: () => adapter.destroy(),
  };
}

export function createAllegroWzaCourierPlugin(options?: {
  readonly fetcher?: typeof fetch;
}): IntegrationPlugin {
  const adapter = new AllegroWzaCourierAdapter(
    options?.fetcher ? { fetcher: options.fetcher } : undefined,
  );

  return {
    manifest: ALLEGRO_WZA_COURIER_MANIFEST,
    validateCredentials: (credentials) =>
      validateAllegroWzaCredentials(credentials),
    validateConfig: (config) => validateAllegroWzaConfig(config),
    resolveBaseUrl: resolveAllegroBaseUrl,
    courierAdapter: adapter,
    courierExtras: {
      isNativeShipmentId: isAllegroWzaShipmentUuid,
      downloadBatchLabels: async (credentials, shipmentIds) => {
        const buffer = await adapter.downloadWzaLabelA6Pdf(
          credentials,
          shipmentIds,
        );
        return { buffer, format: LabelFormat.PDF };
      },
      getDeliveryProposals: async (credentials, input) => {
        const raw = await adapter.getDeliveryProposals(
          credentials,
          input.externalOrderId,
        );
        return mapAllegroDeliveryProposals(raw);
      },
      getShipmentCommandStatus: async (credentials, commandId) => {
        const res = await adapter.getCreateShipmentCommandStatus(
          credentials,
          commandId,
        );
        return {
          commandId: res.commandId,
          status: res.status ?? null,
          shipmentId: res.shipmentId ?? null,
          ...(res.errors ? { errors: res.errors } : {}),
        };
      },
      getShipmentPackageWaybills: async (credentials, shipmentId) => {
        const details = await adapter.getShipmentDetails(
          credentials,
          shipmentId,
        );
        return extractAllegroPackageWaybills(details).map((entry) => ({
          carrierId: entry.carrierId ?? null,
          carrierWaybill: entry.carrierWaybill ?? null,
        }));
      },
      downloadProtocolPdf: (credentials, shipmentIds) =>
        adapter.downloadProtocolPdf(credentials, shipmentIds),
      getPickupProposals: async (credentials, input) => {
        const raw = await adapter.getPickupProposals(credentials, input);
        const pickupTimes = (raw.pickupTimes ?? []).map((item) => ({
          date: item.date,
          ...(item.minTime ? { minTime: item.minTime } : {}),
          ...(item.maxTime ? { maxTime: item.maxTime } : {}),
        }));
        return {
          pickupTimes,
        };
      },
      createPickup: async (credentials, input) => {
        const result = await adapter.createPickup(credentials, input);
        const status =
          result.status === "SUCCESS" || result.status === "ERROR"
            ? result.status
            : "IN_PROGRESS";
        return {
          commandId: result.commandId,
          pickupId: result.pickupId ?? null,
          status,
        };
      },
    },
    destroy: () => adapter.destroy(),
  };
}

export function registerAllegroPlugins(
  registry: IntegrationRegistry,
  options?: { readonly fetcher?: typeof fetch },
): void {
  registry.registerPlugin(createAllegroMarketplacePlugin(options));
  registry.registerPlugin(createAllegroWzaCourierPlugin(options));
}
