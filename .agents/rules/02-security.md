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
4. **OAuth2 CSRF & Single-Use Nonce Replay Protection:**
   - Provider OAuth flows (`/api/v1/integrations/providers/:provider/oauth/start` & `/exchange`) encrypt CSRF state with AES-256-GCM and consume single-use nonces atomically in PostgreSQL (`oauth_nonces` table) so replayed callbacks are rejected across restarts and replicas.
5. **Fail-Closed UI Auth Checks:**
   - Operator console auth checks must fail closed on missing or invalid session responses (never treating unknown/error states as authenticated).

---

## 3. First-Installation Lock, Authentication & Operator Security

1. **Fail-Closed First Installation (`/setup`):**
   - A fresh OpenBase installation with zero active users MUST block all operational UI routes and APIs, redirecting every browser navigation server-side to `/setup`.
   - Initial setup accepts strictly `email` and `password` (minimum 12 characters, maximum 128 characters) and runs inside an advisory-locked PostgreSQL transaction (`pg_advisory_xact_lock`) guarded by the singleton `instance_setup` table so concurrent requests can never create duplicate admin accounts.
   - Once completed, `POST /api/v1/setup/complete` permanently returns `410 Gone`, `/setup` redirects away, and no public self-registration endpoint exists. Headless deployments can pre-create the initial admin before exposing port `3000` via `pnpm run admin:bootstrap`.
2. **Password Hashing & Interactive Sessions:**
   - Passwords are hashed using Node.js `crypto.scrypt` (`N=65536, r=8, p=1`, 16-byte random salt, 64-byte key) with `timingSafeEqual` and constant-time dummy verification for unknown/pending emails.
   - Interactive console sessions use 256-bit cryptographically random opaque tokens stored SHA-256 hashed in `user_sessions` and delivered strictly via `HttpOnly; SameSite=Lax; Path=/` cookies (`Secure` in production/HTTPS), never in `localStorage`.
   - `OPENBASE_DEV_API_KEY` BFF auto-injection is prohibited; interactive console access uses real user sessions in both development and production.
   - Cookie-authenticated state-changing BFF requests (`POST`, `PATCH`, `DELETE`) enforce `Origin`/`Referer` and `Sec-Fetch-Site` CSRF validation.
   - Users authenticated with temporary passwords (`must_change_password = true`) are blocked (`403 urn:problem-type:password-change-required`) from all operational routes until they change their password.
   - Disabling a user (`status = 'DISABLED'`) immediately revokes all active `user_sessions` and invalidates unused reset tokens.
3. **Self-Hosted Password Recovery & Team Onboarding:**
   - Administrators recover forgotten passwords via host CLI (`pnpm run admin:reset-password`, direct hidden prompt/`--password-file` or `--link` for a 30-minute single-use `/reset-password?token=...` URL).
   - Team accounts (`admin`, `manager`, `warehouse_picker`) are created and managed exclusively by `admin` users (`users:read`, `users:write`) via `/settings/users`, using single-use 24-hour invite links (default) or optional temporary passwords, plus one-time 30-minute password reset links.
   - Last-active-admin protection (`409 Conflict`) prevents demoting or disabling the sole active administrator.
4. **Input Validation (TypeBox):**
   - Every route MUST declare strict input schemas (`additionalProperties: false`).
5. **Authentication, RBAC & Rate Limiting:**
   - All management endpoints require a valid DB session, external-IdP JWT (`RS256`/`EdDSA`), or hashed API key normalized into `request.auth`.
   - Roles (`admin`, `manager`, `warehouse_picker`) restrict access to sensitive actions (`users:read`/`users:write` are `admin`-only; `integrations:read`/`integrations:write` are excluded from `warehouse_picker`).
   - Operational views that need integration display names or active courier choices for `warehouse_picker` MUST use `GET /api/v1/integrations/summaries` (guarded by `requireAnyScope(["integrations:read", "orders:read", "shipments:create", "products:read"])`), which returns strictly `{ id, name, type, provider, status }` with zero `config` or encrypted credentials.
   - Auth and setup endpoints enforce strict rate limiting (`@fastify/rate-limit`) and per-user temporary lockout after repeated login failures.
   - Production startup (`NODE_ENV=production`) fails fast if `OPENBASE_SECRET_KEY` is missing or a placeholder, if `CORS_ORIGIN` is `*`, or if `DATABASE_URL` is unset.
6. **Audit Logging:**
   - Every state change on an order, stock adjustment, integration credential change, initial setup, login success/failure, password change/reset, or user lifecycle action must produce an immutable `audit_logs` entry recording `actor_id`, `actor_type`, `action`, `resource`, `timestamp`, `ip_address`, and `changes`.
