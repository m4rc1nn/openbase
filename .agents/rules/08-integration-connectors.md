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

  decrypt<T = Record<string, unknown>>(encrypted: EncryptedCredentials): T {
    const decipher = createDecipheriv(
      this.algorithm,
      this.key,
      Buffer.from(encrypted.iv, "hex"),
    );
    decipher.setAuthTag(Buffer.from(encrypted.tag, "hex"));
    let decrypted = decipher.update(encrypted.ciphertext, "hex", "utf8");
    decrypted += decipher.final("utf8");

    return JSON.parse(decrypted) as T;
  }
}
```

### OAuth2 Refresh Lock (Preventing Token Stampede):

```typescript
export async function getFreshAccessToken(
  integrationId: string,
  credentials: OAuthCredentials,
  redisClient: any,
  refreshTokenFn: (refreshToken: string) => Promise<OAuthTokens>,
): Promise<string> {
  if (credentials.expiresAt > Date.now() + 5 * 60 * 1000) {
    return credentials.accessToken;
  }

  const lockKey = `lock:token-refresh:${integrationId}`;
  const acquired = await redisClient.set(lockKey, "locked", "PX", 10000, "NX");

  if (!acquired) {
    await new Promise((r) => setTimeout(r, 2000));
    return getFreshAccessToken(
      integrationId,
      credentials,
      redisClient,
      refreshTokenFn,
    );
  }

  try {
    const newTokens = await refreshTokenFn(credentials.refreshToken);
    await saveRefreshedTokens(integrationId, newTokens);
    return newTokens.accessToken;
  } finally {
    await redisClient.del(lockKey);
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
