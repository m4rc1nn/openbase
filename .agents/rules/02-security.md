# 02 - Security & Credential Protection

## 1. Zero-Trust Credential Management

OpenBase interacts with high-privilege third-party APIs (marketplaces, couriers, invoicing systems) and stores merchant API keys, OAuth tokens, and client secrets.

### Absolute Rules:

1. **Never Store Plaintext Secrets:** API keys, OAuth refresh tokens, and passwords must NEVER be saved in plain text in the PostgreSQL database.
2. **Envelope Encryption / AES-256-GCM:**
   - All sensitive integration credentials must be encrypted using AES-256-GCM before writing to the database.
   - The master encryption key (`OPENBASE_SECRET_KEY`) must be supplied via environment variable and must be at least 32 bytes (256-bit).
   - An initialization vector (IV) and authentication tag MUST be stored alongside the encrypted payload.
3. **No Hardcoded Secrets or Defaults:** Under no circumstances should test API keys, passwords, or fallback secrets be committed to git.
4. **Environment Segregation:** Use `.env.example` to define required variables with dummy documentation placeholders. Real `.env` files are in `.gitignore`.

---

## 2. Inbound Webhook Security

Marketplaces (e.g., Allegro) and couriers (e.g., InPost) send webhooks to notify OpenBase of order creation, buyer cancellations, and shipping status updates.

1. **Signature Verification:**
   - Every incoming webhook must have its HMAC signature or bearer token verified before any processing.
   - If signature verification fails, reject immediately with `401 Unauthorized` and log an audit security event.
2. **Payload Size & Rate Limiting:**
   - Fastify routes for webhooks must enforce strict body size limits (e.g., `bodyLimit: 1048576` - 1MB).
   - Apply IP rate limiting to prevent webhook amplification attacks.
3. **Idempotency & Replay Protection:**
   - Webhook deliveries must include an idempotency key check (using a dedicated `webhook_events` deduplication table with unique event IDs).
   - If an event ID has already been received within the retention window, respond with `200 OK` without re-triggering the downstream workflow.

---

## 3. API & Operator Security

1. **Input Validation (TypeBox / Zod):**
   - Every route MUST declare strict input schemas.
   - Unknown request properties must be stripped or rejected (`additionalProperties: false`).
2. **Authentication & RBAC:**
   - All management endpoints must require valid JWT session tokens or hashed API tokens.
   - Roles (`admin`, `manager`, `warehouse_picker`) restrict access to sensitive actions (e.g., viewing API credentials vs. scanning packages in WMS).
3. **Audit Logging:**
   - Every state change on an order, stock adjustment, or integration credential change must produce an immutable audit log entry recording: `actor_id`, `actor_type`, `action`, `resource`, `timestamp`, `ip_address`, and `changes`.
