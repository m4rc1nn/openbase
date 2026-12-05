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
   - PDF download, correction invoices, and local S3/MinIO archival.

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

1. **OAuth2 Scopes & Re-Authorization:**
   - Reading checkout-form shipments (`GET /order/checkout-forms/{id}/shipments`) uses `allegro:api:orders:read`.
   - Reading delivery services, command status, shipment details, and downloading A6 labels (`GET /shipment-management/delivery-services`, `GET /shipment-management/shipments/{shipmentId}`, `GET /shipment-management/shipments/create-commands/{commandId}`, `POST /shipment-management/label`) requires `allegro:api:shipments:read`.
   - Creating or cancelling shipments via _Wysyłam z Allegro_ (`POST /shipment-management/shipments/create-commands`) requires `allegro:api:shipments:write`.
   - OpenBase omits the `scope` parameter on `/auth/oauth/authorize` so Allegro grants all scopes configured on the operator's developer app. Existing tokens created before enabling shipment scopes receive HTTP `403` on `/shipment-management/*`; OpenBase surfaces a clear re-authorization notice and falls back cleanly to direct courier connectors.
2. **Label & Shipment Resolution Priority (No Duplicates):**
   - **Priority 1 — Existing Allegro shipments:** Query `GET /order/checkout-forms/{id}/shipments`. If a shipment already exists on Allegro, OpenBase synchronizes its `waybill` and `carrierId` rather than creating a duplicate parcel. Note that `shipments[].id` may be either a WzA UUID (usable directly with `POST /shipment-management/label` `{ shipmentIds: [uuid], pageSize: "A6" }`) or a Base64 legacy tracking ID (for externally attached waybills, where tracking is synced without a WzA PDF).
   - **Priority 2 — Allegro Shipment Management API (_Wysyłam z Allegro_):** For Allegro orders with no existing shipment, match `metadata.allegroDeliveryMethodId` against `GET /shipment-management/delivery-services` (`credentialsId: null` for Allegro Standard methods, or the configured own-contract `credentialsId`). Submit `POST /shipment-management/shipments/create-commands` with an idempotent `commandId` (UUID), poll `GET /shipment-management/shipments/create-commands/{commandId}` until `SUCCESS`, then download the 100x150 mm PDF via `POST /shipment-management/label` (`pageSize: "A6"`, `Accept: application/octet-stream`). For COD shipments, `insurance.amount` MUST be `>= cashOnDelivery.amount`, and `cashOnDelivery.forceRequireIban` must be respected.
   - **Priority 3 — Direct Courier Connectors (Internal Fallback):** For non-Allegro orders, delivery methods unsupported by WzA, or Allegro apps lacking `allegro:api:shipments:write`, fall back to the configured `CourierAdapter` (e.g. InPost ShipX).
3. **100x150 mm Thermal PDF Workflow:**
   - All shipping labels are served through the same-origin BFF (`/api/proxy/v1/shipments/:orderId/label`) supporting `?disposition=inline` (browser PDF preview/print dialog) and `?disposition=attachment` (human-readable filename `etykieta-<order>-<customer>.pdf`), plus batch merged 100x150 mm PDF (`POST /api/proxy/v1/shipments/labels/batch`) for selected orders. Browser silent printing is never promised; operators print through the standard browser print dialog configured for 100x150 mm / 100% scale.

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

1. **TypeBox Boundary Validation (No Leaky Type Guards):**
   - External API payloads are untrusted boundaries. Never write ad-hoc boolean type predicates with partial checks.
   - Always declare schemas with `Type.Object(...)` from `@sinclair/typebox` and validate using `createSchemaValidator(schema).parse(raw)`.
   - Derive static types using `type T = Static<typeof TSchema>`.

2. **Persistent Rate Limiter Lifecycle (`ClientPool`):**
   - Connectors must not recreate and destroy clients on every method invocation, as doing so destroys `RateLimiter` token bucket memory.
   - Adapters must manage client instances using `ClientPool` from `@openbase/integrations-core` keyed by credentials, ensuring persistent rate limiting across requests and clean resource teardown.

3. **Shared Provider Credentials & Sandbox URL Resolution (`@openbase/contracts`):**
   - Core provider credential schemas (`AllegroCredentialsSchema`, `InPostCredentialsSchema`), validation helpers (`validateAllegroCredentials`, `validateInPostCredentials`), expected provider types (`getExpectedIntegrationTypeForProvider`), and endpoint resolution (`PROVIDER_BASE_URLS`, `resolveIntegrationBaseUrl`) live in `@openbase/contracts` and are enforced at both the UI form and `apps/api` boundaries.
   - `credentials.baseUrl` overrides are validated against SSRF at the API boundary (`assertSafeIntegrationBaseUrl` requires HTTPS and blocks loopback, private, and link-local hosts in production).
   - Runtime credential decryption in `apps/api` and `apps/temporal-worker` resolves `baseUrl` via `resolveIntegrationBaseUrl(provider, decryptedCredentials, integration.config)` so explicit `credentials.baseUrl` overrides take precedence, `config.sandbox: true` routes to the official provider sandbox URL, and unset values fall back to production defaults.
   - Courier shipments in `apps/temporal-worker` require a valid `config.senderAddress` in production non-sandbox mode (`MissingSenderAddressError`), while saga cancellation (`cancelCourierShipment`) still looks up deactivated (`INACTIVE`) couriers to prevent orphaned shipments.
   - `packages/integration-allegro` parses combined Polish street lines (`parsePolishStreetLine`) into `street`, `buildingNumber`, and `apartmentNumber`, classifies HTTP `401` (`AllegroAuthenticationError`) separately from HTTP `403` (`AllegroAuthorizationError`), and provides OAuth2 code exchange and token renewal helpers (`exchangeAllegroOAuthCode`, `refreshAllegroOAuthToken`, `AllegroOAuthTokenError`).
   - `createSchemaValidator` in `@openbase/integrations-core` raises typed `SchemaValidationError` failures; `packages/integration-allegro` schemas model legitimate Allegro API nullable/optional fields (`Nullable` / `OptionalNullable` for auction/draft `sellingMode.price`, `stock`, `publication`, B2B/guest `buyer.firstName`/`lastName`/`email`, `payment`, `codBookedPayments`, `delivery`, `invoice.address.company.taxId`, and `summary`) while keeping required fields strict and keeping personal name fields (`customerName`, `deliveryAddress.name`) free of company names. `mapAllegroPaymentStatus` maps `CASH_ON_DELIVERY` orders to `PaymentStatus.CASH_ON_DELIVERY` until positive settlement is reported via `codBookedPayments` (or `payment.paidAmount`), while persisting `allegroPaymentType` (and `allegroCodBookedAmount` when settled) in order `metadata`. `fetchOffers` uses Allegro's maximum `limit=1000` with `publicationStatus: "ALL"` so inactive and ended offers remain tracked for pairings and archive reconciliation.
   - `apps/api` exposes one-click Allegro OAuth2 endpoints (`/v1/integrations/allegro/oauth/config`, `/start`, `/exchange`) using server-side `ALLEGRO_CLIENT_ID`, `ALLEGRO_CLIENT_SECRET`, and `ALLEGRO_REDIRECT_URI` with HMAC-signed CSRF state; `apps/temporal-worker` serializes per-integration token refresh in PostgreSQL via `SELECT ... FOR UPDATE` (`resolveFreshIntegrationRuntimeCredentials` / `withFreshIntegrationCredentials`) and marks integrations `ERROR` on `invalid_grant` without ever exposing secrets to the UI.

```

```
