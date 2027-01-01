# 08 - Integration Connectors (Marketplace, Courier, Invoicing)

## 1. Unified Integration Taxonomy

All connectors in `packages/integrations/*` adhere to three foundational classes:

1. MarketplaceConnector (Allegro, Amazon, eBay, Shopify, WooCommerce):
   - Inbound order synchronization.
   - Inventory quantity and price push.
   - Tracking number and shipment fulfillment confirmation.
2. CourierConnector (InPost Paczkomaty/Kurier, DPD, DHL, FedEx, Poczta Polska):
   - Geolocation search for pickup lockers / parcel shops (e.g. InPost APM points).
   - Shipment creation and return label generation.
   - Waybill retrieval (PDF, ZPL, EPL formats) and parcel tracking status mapping.
3. InvoiceConnector (Fakturownia, wFirma, Subiekt, iFirma):
   - VAT invoice and fiscal receipt issuance.
   - PDF download and correction invoices (stateless streaming; no object storage archival).

---

## 2. Token Vault and Distributed Refresh Lock Pattern

Marketplaces rely on OAuth2 refresh tokens. Connectors must use distributed locking to avoid concurrent refresh collisions:

```typescript
import { createCipheriv, createDecipheriv, randomBytes } from "crypto";

export interface EncryptedCredentials {
  ciphertext: string;
  iv: string;
  tag: string;
}

export class CredentialVault {
  private readonly algorithm = "aes-256-gcm";
  private readonly key: Buffer;

  constructor(secretHexKey: string) {
    this.key = Buffer.from(secretHexKey, "hex");
  }

  encrypt(data: Record<string, unknown>): EncryptedCredentials {
    const iv = randomBytes(12);
    const cipher = createCipheriv(this.algorithm, this.key, iv);
    let ciphertext = cipher.update(JSON.stringify(data), "utf8", "hex");
    ciphertext += cipher.final("hex");
    const tag = cipher.getAuthTag().toString("hex");

    return { ciphertext, iv: iv.toString("hex"), tag };
  }

  decrypt(encrypted: EncryptedCredentials): Record<string, unknown> {
    const decipher = createDecipheriv(
      this.algorithm,
      this.key,
      Buffer.from(encrypted.iv, "hex"),
    );
    decipher.setAuthTag(Buffer.from(encrypted.tag, "hex"));
    let decrypted = decipher.update(encrypted.ciphertext, "hex", "utf8");
    decrypted += decipher.final("utf8");

    const parsed: unknown = JSON.parse(decrypted);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new Error("Decrypted payload must be a JSON object");
    }
    return Object.fromEntries(Object.entries(parsed));
  }
}
```

### OAuth2 Refresh Lock (Preventing Token Stampede):

```typescript
interface LockClient {
  set(
    key: string,
    value: string,
    mode: "PX",
    ttlMs: number,
    flag: "NX",
  ): Promise<string | null>;
  del(key: string): Promise<number>;
}

export async function getFreshAccessToken(
  integrationId: string,
  credentials: OAuthCredentials,
  lockClient: LockClient,
  refreshTokenFn: (refreshToken: string) => Promise<OAuthTokens>,
): Promise<string> {
  if (credentials.expiresAt > Date.now() + 5 * 60 * 1000) {
    return credentials.accessToken;
  }

  const lockKey = `lock:token-refresh:${integrationId}`;
  const acquired = await lockClient.set(lockKey, "locked", "PX", 10000, "NX");

  if (!acquired) {
    await new Promise((r) => setTimeout(r, 2000));
    return getFreshAccessToken(
      integrationId,
      credentials,
      lockClient,
      refreshTokenFn,
    );
  }

  try {
    const newTokens = await refreshTokenFn(credentials.refreshToken);
    await saveRefreshedTokens(integrationId, newTokens);
    return newTokens.accessToken;
  } finally {
    await lockClient.del(lockKey);
  }
}
```

---

## 3. Leaky Bucket / Token Bucket Rate Limiting Engine

External providers enforce strict quotas (e.g. Allegro 9,000 req/min; InPost 10 req/sec). Connectors must throttle outbound calls:

```typescript
export class RateLimiter {
  private queue: Array<() => void> = [];
  private activeCount = 0;

  constructor(
    private readonly maxRequestsPerInterval: number,
    private readonly intervalMs: number,
  ) {
    setInterval(() => this.drain(), this.intervalMs);
  }

  private drain() {
    this.activeCount = 0;
    while (
      this.queue.length > 0 &&
      this.activeCount < this.maxRequestsPerInterval
    ) {
      this.activeCount++;
      const next = this.queue.shift();
      if (next) next();
    }
  }

  async acquire(): Promise<void> {
    if (this.activeCount < this.maxRequestsPerInterval) {
      this.activeCount++;
      return;
    }
    return new Promise((resolve) => {
      this.queue.push(resolve);
    });
  }
}
```

---

## 4. Inbound Webhook Pipeline Standard

1. Fastify Receiver preserves raw request buffer for HMAC signature verification.
2. Receiver checks `webhook_events` table by `(source, external_event_id)` for duplicate delivery.
3. If duplicate, immediately return HTTP 200 without reprocessing.
4. If new, insert into `webhook_events` (status: `PENDING`), start Temporal workflow, and return HTTP 200 in less than 200ms.

```typescript
import { createHmac, timingSafeEqual } from "crypto";

export function verifyWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string,
  secret: string,
): boolean {
  const hmac = createHmac("sha256", secret).update(rawBody).digest("hex");
  const expected = Buffer.from(signatureHeader, "utf8");
  const actual = Buffer.from(hmac, "utf8");

  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
```

---

## 5. Unified Courier Interface Specification

```typescript
export interface CourierAdapter {
  readonly id: string;
  readonly name: string;
  readonly supportedFormats: Array<"PDF" | "ZPL" | "EPL">;

  validateCredentials(credentials: Record<string, unknown>): Promise<boolean>;

  searchPickupPoints(params: {
    countryCode: string;
    latitude?: number;
    longitude?: number;
    query?: string;
  }): Promise<Array<PickupPoint>>;

  createShipment(
    credentials: Record<string, unknown>,
    payload: CreateShipmentPayload,
  ): Promise<ShipmentResult>;

  cancelShipment(
    credentials: Record<string, unknown>,
    shipmentId: string,
  ): Promise<void>;

  getTrackingStatus(
    credentials: Record<string, unknown>,
    trackingNumber: string,
  ): Promise<TrackingStatus>;
}
```

---

## 5a. Allegro Shipment Management API (_Wysyłam z Allegro_) & Label Hierarchy

Verified against the Allegro REST API specification (`developer.allegro.pl`):

1. **Dedicated `ALLEGRO_WZA` Courier Integration & Shared OAuth2:**
   - `ALLEGRO_WZA` is modeled as a dedicated `IntegrationType.COURIER` plugin (`createAllegroWzaCourierPlugin` registered via `registerAllegroPlugins`) with `CourierBindingMode.MARKETPLACE_BOUND`, sharing `AllegroBaseClient` / `ClientPool` rate limiting and reusing the OAuth2 credentials of its parent `ACTIVE` `ALLEGRO` `MARKETPLACE` integration on the same `accountId` (`integrations.parent_integration_id` as single source of truth) via `withFreshIntegrationCredentials` — never duplicating OAuth2 or token refresh.
   - Provider capability descriptors (`COURIER_PROVIDER_DESCRIPTORS`) and order-level courier eligibility rules (`evaluateCourierEligibilityForOrder`, `resolveEligibleCouriersForOrder`) live in the browser-safe shared domain layer `@openbase/integrations-core/eligibility` (never in `@openbase/contracts`). `MARKETPLACE_BOUND` couriers are eligible strictly when `order.integrationId === courier.parentIntegrationId` and the parent marketplace is `ACTIVE`, with at most one `ACTIVE` bound courier per parent marketplace (`integrations_active_parent_courier_uidx`). `INDEPENDENT` couriers (e.g. `INPOST`) are eligible for orders from any channel.
   - Deactivating a parent `MARKETPLACE` integration cascade-deactivates its dependent bound couriers in the same database transaction while preserving their configuration and credentials; reactivating the parent marketplace never auto-reactivates dependent couriers.
   - `ALLEGRO_WZA` configuration (`config`) supports optional `senderAddress` (label sender), separate `defaultPickupAddress` (courier pickup `address`), `codIban` (must match Allegro payout settings; Mod-97 syntax checked), `codOwnerName`, `wzaCredentialsId` (mapped to API `credentialsId`), `textOnLabelTemplate`, `defaultAdditionalServices`, and `defaultAdditionalProperties` (validated against per-order `delivery-proposals` options; `deliveryMethodId` is not required in integration config).
2. **OAuth2 Scopes & Re-Authorization:**
   - Reading checkout-form shipments (`GET /order/checkout-forms/{id}/shipments`) uses `allegro:api:orders:read`.
   - Reading delivery proposals, command status, shipment details, A6 labels, protocols, and pickups (`GET /shipment-management/delivery-proposals/{orderId}`, `GET /shipment-management/shipments/{shipmentId}`, `GET /shipment-management/shipments/create-commands/{commandId}`, `POST /shipment-management/label`, `POST /shipment-management/protocol`, `POST /shipment-management/pickup-proposals`) requires `allegro:api:shipments:read`.
   - Creating/cancelling shipments or scheduling pickups (`POST /shipment-management/shipments/create-commands`, `POST /shipment-management/shipments/cancel-commands`, `POST /shipment-management/pickups/create-commands`) requires `allegro:api:shipments:write`.
   - Do NOT build new logic on deprecated `GET /shipment-management/delivery-services`.
3. **Label & Shipment Resolution Priority, Multi-Package Idempotency, and Saga Safety:**
   - **Priority 1 — Existing Allegro shipments:** Query `GET /order/checkout-forms/{id}/shipments`. If a shipment already exists on Allegro, OpenBase synchronizes it as `source: "ALLEGRO_EXISTING"` (`createdByOperation: false`) and NEVER cancels it during saga compensation.
   - **Priority 2 — Allegro Shipment Management API (_Wysyłam z Allegro_):** For orders routed through `ALLEGRO_WZA`, fetch `GET /shipment-management/delivery-proposals/{orderId}`. COD amount and currency come strictly from `suggestedInput.cashOnDelivery` (never computed from `order.totalGross`), validated against `deliveryOptions` limits and `forceRequireIban`. Multi-package dispatch supports up to 10 packages: `DPD` uses a single command with `packages[]`, while other carriers use separate per-package commands, each durably tracked in `shipment_commands` (`account_id, dispatch_idempotency_key, package_index` unique index) for partial-success resume without duplicates. Generating a label leaves the order in `PACKED` (never `DISPATCHED`).
   - **Priority 3 — Direct Courier Connectors (Internal Fallback):** For non-Allegro orders or explicit direct courier selection, fall back to the configured `CourierAdapter` (e.g. InPost ShipX).
4. **Tracking, Protocol PDF, Pickups & 100x150 mm Thermal PDF Workflow:**
   - Waybills and `carrierId` are read from `packages[].transportingInfo` (`carrierId`, `carrierWaybill`, handling empty `""` pending waybills cleanly) and queried via `GET /order/carriers/{carrierId}/tracking?waybill=...` (up to 20 waybills per batch). Scheduled Temporal tracking sync (`syncShipmentTrackingWorkflow`, interval `TRACKING_SYNC_INTERVAL_MINUTES`, default `10`) also reconciles Allegro fulfillment statuses that do not bump `checkoutForm.updatedAt` (using `GET /order/events` with `integrations.config.allegroLastEventId` cursor + open `NEW`/`PAID`/`PACKED` order checks via `GET /order/checkout-forms/{id}`), backfills missing `ALLEGRO_EXISTING` shipments, persists shipment progress (`IN_TRANSIT`, `DELIVERED`), and transitions the parent `DISPATCHED` order to `DELIVERED` once all non-cancelled shipments are `DELIVERED`. Allegro `fulfillment.status = PICKED_UP` also maps inbound to `OrderStatus.DELIVERED`, while outbound `OrderStatus.DELIVERED` is skipped because Allegro `fulfillment.status` has no `DELIVERED` state.
   - Batch protocol PDFs (`POST /v1/shipments/protocol` -> `POST /shipment-management/protocol`) and courier pickups (`POST /v1/shipments/pickup-proposals` / `POST /v1/shipments/pickups` using `address` and `pickupTimes` / `pickupTime`) operate on active courier shipments via `plugin.courierExtras`.
   - All shipping labels are served through `/api/proxy/v1/shipments/:orderId/label` (`?disposition=inline|attachment`) and batch merged 100x150 mm PDF (`/api/proxy/v1/shipments/labels/batch`).

---

## 5b. Erli Shipping API (_Przesyłki z ERLI_)

Verified against the Erli Shop API OpenAPI specification (`https://erli.pl/svc/shop-api/doc/swagger.json`):

1. **Dedicated `ERLI_SHIPPING` Courier Integration & Shared API Key:**
   - `ERLI_SHIPPING` is modeled as a `IntegrationType.COURIER` plugin (`createErliShippingCourierPlugin` registered via `registerErliPlugins`) with `CourierBindingMode.MARKETPLACE_BOUND`, `requiredParentProvider: CoreIntegrationProvider.ERLI`, `inheritsParentCredentials: true`, and `maxActivePerParent: 1`.
   - Credentials use `{ mode: "LINKED_MARKETPLACE" }` and reuse the parent `ACTIVE` `ERLI` marketplace integration's static Bearer API key via `integrations.parent_integration_id`.
   - `ERLI_SHIPPING` configuration (`config`) supports optional `defaultPostingPointId` (positive integer or numeric string; omitted lets Erli use the seller's default posting point), `additionalInformationTemplate` (3..100 chars, supports `{{orderNumber}}`), and `sandbox`.
   - Auto-recommendation in `resolveEligibleCouriersForOrder` and auto-routing in Temporal only select `ERLI_SHIPPING` when the order's `deliveryMethodId` matches an Erli-brokered method (`^(?:erli|internal)[A-Z]`, from `/dictionaries/shippingMethods`). Non-Erli methods fall through to direct couriers.
2. **Parcel Creation (`POST /shipping/parcels/`), Units, and Async Waybills:**
   - Dimensions are sent in **millimeters** (`width`, `height`, `length`, 1..2000) and weight in **grams** (integer, 10..700000), converted from OpenBase `cm`/`kg` inside `ErliShippingCourierAdapter`.
   - `shipping.receiver` is intentionally omitted by default so Erli uses the order's buyer/pickup data and avoids error `1109` across multi-package shipments.
   - `POST /shipping/parcels/` supports multi-package dispatch in a single array request and does NOT return `waybills` immediately. The adapter polls `POST /shipping/parcels/_search` (bounded attempts) to capture `trackingNumber` and falls back to `"PENDING"` if still generating.
   - `createErliMarketplacePlugin().marketplaceExtras.getExistingOrderShipments` queries `POST /shipping/parcels/_search` by `orderId` (excluding `canceled` and `error` parcels) so pre-existing parcels are reused as `source: "ERLI_EXISTING"` (`createdByOperation: false`) and never cancelled during saga compensation.
   - `updateMarketplaceFulfillment` skips `POST /shipping/external` for both `ERLI_SHIPPING` and `ERLI_EXISTING` because Erli binds native parcel tracking automatically.
3. **Stateless Live Labels, Pickup Protocols, Cancellation & Batch Tracking:**
   - Live label retrieval (`fetchLiveShipmentLabel`) re-fetches parcel `shipping.waybills[]` URLs, validates HTTPS/SSRF safety (and never sends the Erli Bearer API key to third-party storage origins), and merges multi-parcel PDFs in `apps/api` via `pdf-lib` (`courierExtras.downloadLabelBuffers`).
   - Cancellation calls `DELETE /shipping/parcels/{id}` directly (treating 404/already-cancelled idempotently), resolving creation-time `metadata.linkedMarketplaceIntegrationId` when present during Temporal saga compensation.
   - Pickup protocols use `GET /shipping/pickupProtocols?parcelIds=...` via `plugin.courierExtras.downloadProtocolPdf` (`supportsProtocolPdf: true`, `supportsDeliveryProposals: false`, `supportsPickupScheduling: false`).
   - Scheduled tracking sync (`syncCarrierTrackingBatch`) polls active `ERLI_SHIPPING` / `ERLI_EXISTING` parcels via `POST /shipping/parcels/_search` (`field: "id", operator: "in"`), normalizes Erli camelCase statuses inside `packages/integration-erli` to OpenBase tracking codes (`IN_TRANSIT`, `DELIVERED`, `RETURNED`, `CANCELLED`, `CREATED`), backfills `"PENDING"` tracking numbers, and transitions `DISPATCHED` orders to `DELIVERED` when all non-cancelled shipments are delivered.

---

## 6. Modular Connector Architecture & Boundary Validation Standards

To ensure long-term scalability and prevent monolithic single-file decay as integrations expand, every connector package MUST follow this domain-modular layout:

```text
packages/integration-<provider>/src/
├── schemas/ # TypeBox schemas and inferred static types (no raw types)
│ ├── index.ts # Unified barrel export
│ ├── credentials.ts # ProviderCredentialsSchema & validator
│ └── <domain>.ts # Domain-specific payload schemas (e.g. orders, inventory, tracking)
├── client/ # Modular HTTP clients isolating API domains
│ ├── base-client.ts # Base HTTP transport, auth injection, and RateLimiter
│ ├── <domain>-client.ts # Domain client using compiled TypeBox validators
│ └── index.ts # Composite client or client exports
├── mappers/ # Pure transformation functions between provider & OpenBase DTOs
│ ├── index.ts
│ └── <entity>-mapper.ts # Pure conversion functions
├── adapter.ts # Thin adapter implementing MarketplaceAdapter / CourierAdapter
└── index.ts # Public package exports
```

### Core Connector Rules:

1. **TypeBox Boundary Validation & Exhaustive Mappers (No Leaky Type Guards):**
   - External API payloads are untrusted boundaries. Never write ad-hoc boolean type predicates with partial checks.
   - Always declare schemas with `Type.Object(...)` from `@sinclair/typebox` and validate using `createSchemaValidator(schema).parse(raw)`.
   - Derive static types using `type T = Static<typeof TSchema>`.
   - Open external enum strings that may gain future values (e.g. Allegro `fulfillment.status`, Erli `sellerStatus`) must stay `Type.String()` at the TypeBox boundary so unknown future values never break sync, and must be narrowed once via an explicit parser (`parseAllegroFulfillmentStatus`, `parseErliSellerStatus`) into a strict union before entering exhaustive `switch` statements or `Readonly<Record<KnownUnion, number>>` rank maps.
   - HTTP error-body extraction (`extract*ErrorDetail`) must also use TypeBox `.check()` schemas (falling back to truncated plain text for non-JSON proxy/gateway responses) instead of manual `isRecord`/`typeof` chains.
   - Never add redundant fallback defaults (`??`), optional chaining (`?.`), or `Number.isFinite` checks inside mappers on fields already guaranteed by required TypeBox schemas.

2. **Persistent Rate Limiter Lifecycle (`ClientPool`):**
   - Connectors must not recreate and destroy clients on every method invocation, as doing so destroys `RateLimiter` token bucket memory.
   - Adapters must manage client instances using `ClientPool` from `@openbase/integrations-core` keyed by credentials, ensuring persistent rate limiting across requests and clean resource teardown.

3. **Shared Provider Credentials & Sandbox URL Resolution (`@openbase/contracts`):**
   - Core provider credential schemas and provider-specific DTOs (`AllegroCredentialsSchema`, `ErliCredentialsSchema`, `InPostCredentialsSchema`, validation helpers, expected provider types, and `PROVIDER_BASE_URLS` / `resolveIntegrationBaseUrl`) live under `packages/contracts/src/providers/{allegro,erli,inpost}.ts` (re-exported from `@openbase/contracts`) and are enforced at both the UI form and `apps/api` boundaries.
   - Courier capability descriptors (`supportedCodCurrencies`, `supportsDeliveryProposals`, `supportsProtocolPdf`, `supportsPickupScheduling`) are registered declaratively in `packages/integrations-core/src/eligibility/descriptors.ts` via `registerCourierProviderDescriptor()`.
   - `credentials.baseUrl` overrides are validated against SSRF at the API boundary (`assertSafeIntegrationBaseUrl` requires HTTPS and blocks loopback, private, and link-local hosts in production).
   - Runtime credential decryption in `apps/api` and `apps/temporal-worker` resolves `baseUrl` via `resolveIntegrationBaseUrl(provider, decryptedCredentials, integration.config)` so explicit `credentials.baseUrl` overrides take precedence, `config.sandbox: true` routes to the official provider sandbox URL, and unset values fall back to production defaults.
   - Courier shipments in `apps/temporal-worker` require a valid `config.senderAddress` in production non-sandbox mode (`MissingSenderAddressError`), while saga cancellation (`cancelCourierShipment`) still looks up deactivated (`INACTIVE`) couriers to prevent orphaned shipments.
   - `packages/integration-allegro` parses combined Polish street lines (`parsePolishStreetLine`) into `street`, `buildingNumber`, and `apartmentNumber`, classifies HTTP `401` (`AllegroAuthenticationError`) separately from HTTP `403` (`AllegroAuthorizationError`), and provides OAuth2 code exchange and token renewal helpers (`exchangeAllegroOAuthCode`, `refreshAllegroOAuthToken`, `AllegroOAuthTokenError`).
   - `createSchemaValidator` in `@openbase/integrations-core` raises typed `SchemaValidationError` failures; `packages/integration-allegro` schemas model legitimate Allegro API nullable/optional fields (`Nullable` / `OptionalNullable` for auction/draft `sellingMode.price`, `stock`, `publication`, B2B/guest `buyer.firstName`/`lastName`/`email`, `payment`, `codBookedPayments`, `delivery`, `invoice.address.company.taxId`, and `summary`) while keeping required fields strict and keeping personal name fields (`customerName`, `deliveryAddress.name`) free of company names. `mapAllegroPaymentStatus` maps `CASH_ON_DELIVERY` orders to `PaymentStatus.CASH_ON_DELIVERY` until positive settlement is reported via `codBookedPayments` (or `payment.paidAmount`), while persisting `allegroPaymentType` (and `allegroCodBookedAmount` when settled) in order `metadata`. `fetchOffers` uses Allegro's maximum `limit=1000` with `publicationStatus: "ALL"` so inactive and ended offers remain tracked for pairings and archive reconciliation.
   - `apps/api` exposes generic provider OAuth2 endpoints (`/v1/integrations/providers/:provider/oauth/config`, `/start`, `/exchange`) driven by `plugin.oauth` with AES-256-GCM encrypted CSRF state tokens and atomic DB-backed `oauth_nonces` replay protection; both `apps/api` and `apps/temporal-worker` serialize per-integration token refresh in PostgreSQL via `refreshOAuthCredentialsLocked` (`SELECT ... FOR UPDATE`) and mark integrations `ERROR` on `invalid_grant` without ever exposing secrets to the UI.
   - `CourierAdapter` defines an optional `downloadLabel?(credentials, shipmentId, format?)` method. Labels are never uploaded to S3/MinIO or stored in a separate archive table during shipment creation; `GET /v1/orders/:id/shipment/label` and batch PDF merging stream labels directly via `plugin.courierExtras` (`getShipmentCommandStatus`, `getShipmentPackageWaybills`) and `adapter.downloadLabel` through `apps/api/src/services/shipments/{wza-commands,fetch-live-label,label-stream}.ts`.
   - Adding a new integration requires creating `packages/integration-<provider>` exporting a `register<Provider>Plugins(registry)` function (implementing `IntegrationPlugin`, `ProviderManifest`, optional `oauth`, `webhooks`, `courierExtras`, `marketplaceExtras`, `enrichRuntimeCredentials`, and throwing unified `Integration*Error` subclasses from `@openbase/integrations-core`) and registering it in exactly two places: `apps/api/src/services/index.ts` and `apps/temporal-worker/src/activities/context.ts`.
   - `packages/integration-erli` implements the `ERLI` `MARKETPLACE` plugin (`registerErliPlugins`) using static Bearer API key auth (`Authorization: Bearer <apiKey>`), cursor-based order (`POST /orders/_search`) and product (`POST /products/_search`) pagination, batch stock sync (`PATCH /products/batch-update` with `overrideFrozen: ["stock"]` by default, configurable via `config.overrideFrozenStock`), external tracking registration (`POST /shipping/external`) + `PATCH /orders/{id}/status`, and Bearer-token webhook verification.

### New Connector Parity Checklist (Mandatory)

Whenever adding a new marketplace or courier connector, verify every item below:

1. **Contracts (`packages/contracts`):** Add provider ID to `CoreIntegrationProvider`, `PROVIDER_BASE_URLS`, `CORE_PROVIDER_TYPES`, `getExpectedIntegrationTypeForProvider`, `resolveIntegrationBaseUrl`, and create `packages/contracts/src/providers/<provider>.ts`.
2. **Connector Hardening (`packages/integration-<provider>`):** Implement `ClientPool`, `BaseHttpClient` rate limiting + 429 retries, 401/403/API error subclasses (`*AuthenticationError`, `*AuthorizationError`, `*ApiError` — normalized automatically by suffix in Temporal and frontend error mappers), TypeBox `.check()` error-body parsing, idempotent tracking attachment (`attachTrackingIfMissing`), fulfillment regression guards (`wouldRegress*` with exhaustive `Readonly<Record<KnownUnion, number>>` rank maps), and `marketplaceExtras` (`fetchOrderById`, `fetchChangedOrderIds` when supported).
3. **Composition Roots:** Register `register<Provider>Plugins` in `apps/api/src/services/index.ts` and `apps/temporal-worker/src/activities/context.ts` (shared worker import copy reads `manifest.displayName` automatically).
4. **Provider-Agnostic UI, Copy & i18n:** Mark advanced settings with `advanced: true` in `ProviderManifest.fields` (no edits to `integration-form-dialog.tsx`), add plain-language `en`/`pl` labels in `apps/web/messages/{en,pl}.json`, and register any new `labelKey` / `descriptionKey` values in `KNOWN_FIELD_MESSAGE_KEYS` in `apps/web/src/features/integrations/declarative-field-renderer.tsx`.
5. **Tests:** Ship recorded JSON fixture tests (`adapter.test.ts`, `offers.test.ts`, `plugin.test.ts`) plus API contract-validation tests (`apps/api/tests/services/contract-validation.test.ts`) and worker activity tests.

```

```
