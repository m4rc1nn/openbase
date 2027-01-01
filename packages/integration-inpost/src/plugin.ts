import {
  CoreIntegrationProvider,
  CourierBindingMode,
  IntegrationType,
  LabelFormat,
  PROVIDER_BASE_URLS,
  validateInPostCredentials,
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
import { InPostCourierAdapter } from "./adapter";

const INPOST_URLS = PROVIDER_BASE_URLS[CoreIntegrationProvider.INPOST];

function readTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveInPostBaseUrl(
  credentials: Readonly<Record<string, unknown>>,
  config?: IntegrationConfig | null,
): string | undefined {
  const explicit = readTrimmedString(credentials["baseUrl"]);
  if (explicit) {
    return explicit;
  }
  if (config?.sandbox === true) {
    return INPOST_URLS.sandbox;
  }
  return undefined;
}

function classifyInPostWebhookEvent(event: {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}): WebhookAction {
  const normalizedType = event.eventType.trim().toUpperCase();
  const payloadData = isRecord(event.payload["payload"])
    ? event.payload["payload"]
    : event.payload;
  const trackingNumber =
    readTrimmedString(payloadData["tracking_number"]) ??
    readTrimmedString(payloadData["trackingNumber"]);
  const shipmentId =
    typeof payloadData["shipment_id"] === "string" ||
    typeof payloadData["shipment_id"] === "number"
      ? String(payloadData["shipment_id"])
      : readTrimmedString(payloadData["shipmentId"]);

  if (
    normalizedType.includes("SHIPMENT") ||
    normalizedType.includes("TRACKING") ||
    normalizedType.includes("DISPATCH") ||
    normalizedType.includes("DELIVERED")
  ) {
    return {
      kind: "UPDATE_TRACKING",
      ...(trackingNumber !== undefined ? { trackingNumber } : {}),
      ...(shipmentId !== undefined ? { shipmentId } : {}),
    };
  }

  return {
    kind: "IGNORE",
    reason: `Unhandled InPost webhook event type '${event.eventType}'.`,
  };
}

export const INPOST_COURIER_MANIFEST: ProviderManifest = {
  id: CoreIntegrationProvider.INPOST,
  displayName: "InPost Paczkomaty / Kurier",
  type: IntegrationType.COURIER,
  bindingMode: CourierBindingMode.INDEPENDENT,
  inheritsParentCredentials: false,
  maxActivePerParent: null,
  defaultBaseUrls: INPOST_URLS,
  auth: {
    modes: ["manual"],
  },
  capabilities: {
    supportsWebhooks: true,
    supportsLabelDownload: true,
    supportsPickupPoints: true,
    supportedLabelFormats: [LabelFormat.PDF, LabelFormat.ZPL, LabelFormat.EPL],
    supportedCodCurrencies: ["PLN"],
  },
  fields: [
    {
      key: "token",
      target: "credentials",
      kind: "password",
      label: "ShipX API Token",
      labelKey: "fields.token.label",
      required: true,
      secret: true,
    },
    {
      key: "organizationId",
      target: "credentials",
      kind: "text",
      label: "Organization ID",
      labelKey: "fields.organizationId.label",
      required: true,
    },
    {
      key: "sandbox",
      target: "config",
      kind: "boolean",
      label: "Use InPost Sandbox",
      labelKey: "fields.inpostSandbox.label",
      description: "Connect to sandbox-api-shipx-pl.easypack24.net.",
      descriptionKey: "fields.inpostSandbox.description",
      advanced: true,
      defaultValue: false,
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
    },
    {
      key: "baseUrl",
      target: "credentials",
      kind: "text",
      label: "API Base URL Override",
      labelKey: "fields.baseUrl.label",
      required: false,
      advanced: true,
      placeholder: INPOST_URLS.production,
    },
  ],
};

export function createInPostCourierPlugin(options?: {
  readonly fetcher?: typeof fetch;
}): IntegrationPlugin {
  const adapter = new InPostCourierAdapter(
    options?.fetcher ? { fetcher: options.fetcher } : undefined,
  );

  return {
    manifest: INPOST_COURIER_MANIFEST,
    validateCredentials: (credentials) =>
      validateInPostCredentials(credentials),
    resolveBaseUrl: resolveInPostBaseUrl,
    courierAdapter: adapter,
    webhooks: createHmacWebhookCapability({
      signatureHeaders: ["x-inpost-signature", "x-webhook-signature"],
      classifyWebhookEvent: classifyInPostWebhookEvent,
    }),
    destroy: () => adapter.destroy(),
  };
}

export function registerInPostPlugins(
  registry: IntegrationRegistry,
  options?: { readonly fetcher?: typeof fetch },
): void {
  registry.registerPlugin(createInPostCourierPlugin(options));
}
