# 06 - Frontend Architecture & WMS UX Standards

## 1. Application Role & Characteristics

The frontend (`apps/web`) is an **intensive e-commerce operations dashboard and warehouse workstation (WMS)**. It is built using **Next.js 16 (App Router), React 19, Tailwind CSS v4, shadcn/ui, and strict TypeScript**.

It must satisfy three distinct user personas:

1. **Store Manager / E-commerce Specialist:** Managing listings, order statuses, marketplace mappings, and courier accounts. Needs rich filters, dense data tables, and batch actions.
2. **Warehouse Operator (Pick & Pack):** Rapidly scanning barcodes on physical packages, verifying order contents, and printing thermal labels. Needs 100% keyboard/scanner operation, high contrast, audio feedback, and zero mouse dependency.
3. **Admin / Developer:** Configuring webhooks, viewing system health, inspecting Temporal workflow failures, and checking API rate limits.

---

## 2. Core UI, Transport & State Architecture

### Server-Side BFF Proxy (`/api/proxy/[...path]`) & Auth BFF (`/api/auth/*`):

- Browser code MUST communicate with Fastify exclusively through the Next.js BFF (`/api/proxy/*` and `/api/auth/*`), never directly via `NEXT_PUBLIC_API_URL`.
- Upstream destination is configured strictly server-side via `OPENBASE_API_URL`.
- The proxy enforces an explicit allowlist of API paths and HTTP methods, rejects unsafe or traversal segments, forwards correlation IDs (`x-request-id`) and `idempotency-key`, forwards the `HttpOnly` session cookie via `x-openbase-session`, enforces `Origin`/`Referer` + `Sec-Fetch-Site` CSRF validation on cookie-authenticated mutations, preserves status codes and content types, and streams binary responses (such as PDF/ZPL waybill downloads) without buffering.
- Dedicated `/api/auth/*` BFF handlers (`status`, `setup`, `login`, `logout`, `logout-all`, `password`, `reset-password`) manage the `HttpOnly; SameSite=Lax; Path=/` (`Secure` in production/HTTPS) session cookie server-side and strip raw session tokens from browser JSON payloads.
- `OPENBASE_DEV_API_KEY` auto-injection is permanently removed; both development and production authenticate interactive users via `/setup` and `/login`.
- Route groups enforce a hard server-side authentication gate (`getServerAuthState()` in `app/(console)/layout.tsx` and `app/(auth)/*/page.tsx`): uninitialized instances unconditionally redirect all routes to `/setup`; unauthenticated users redirect to `/login`; users with `mustChangePassword` redirect to `/change-password`.
- `next.config.js` configures `output: "standalone"` and baseline security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy`).
- The BFF is strictly a transport and authentication boundary; no business logic belongs in proxy handlers.

### UI Component System & Theming:

- **Tailwind CSS v4 + shadcn/ui (`components/ui/`):** Semantic CSS-variable design tokens (`app/globals.css`), incremental component installation via `shadcn`, and React 19 native composition (`render` props, no `forwardRef`).
- **OpenBase Domain Components (`src/components/openbase/`):** Domain-specific wrappers (`PageHeader`, `StatusBadge`, `EmptyState`, `HealthIndicator`, `ThemeToggle`, `OperationsOverview`, `ProblemAlert`, `ConfirmActionDialog`, `ToastProvider`/`useToast`, `QueryLoadingCard`, `QueryNoticeCard`, `QueryErrorCard`, `EntityThumbnail`) built on top of `shadcn/ui` primitives, with shared locale-aware formatting in `src/lib/formatters.ts` and RFC 4180 formula-safe CSV export in `src/lib/csv-export.ts`.
- **Shared Operational Table Architecture (`src/components/data-table/`):** Standardized TanStack Table v8 primitives (`DataTable`, `createExpandColumn`, `createSelectionColumn`, `isInteractiveEventTarget`, `DataTableToolbar`, `DataTablePagination`, `DataTableBulkBar`, `DataTableRowActions`, `DataTableEmptyState`, `useEntitySelection`) used across `/orders`, `/products` (both product and nested variant tables), and `/marketplace-offers`. Tight left utility columns (`select` `w-10`, `expand` `w-9` with 32px trigger) keep content flush without visual gaps; right-edge `actions` columns use content-fit sticky cells (`w-px whitespace-nowrap bg-card`) and expose `>= 32px` visible buttons (`size-8` / `size="sm"`). Rows opt into explicit `onRowClick` (`cursor-pointer`, protected by `isInteractiveEventTarget` so clicks on checkboxes, buttons, links, inputs, menus, or active text selections never fire row actions); expandable tables enforce at most one expanded row per sibling level with a subtle primary-border active state and calm secondary surface (`bg-muted/20`) on inactive sibling rows. Selection is keyed by entity UUID (`useEntitySelection(filtersKey)`), preserves across pagination of the same filtered view, resets when filters change, and displays `"X selected (of Y loaded)"` in the bottom bulk bar (`pb-20` clearance).
- **Navigation Groups (`src/components/layout/navigation.ts`):** Grouped into `Overview` (`Overview` `/`), `Fulfillment` (`Orders` `/orders`, `Packing` `/packing`), `Catalog & Stock` (`Products` `/products`, `Offers` `/marketplace-offers`), and `Settings` (`Integrations` `/integrations`, `Users` `/settings/users` gated by `users:read`), filtered dynamically by the authenticated user's scopes. `AppShell` renders an account menu with role display, `Change password`, `Sign out`, and `Sign out all devices`. `/` (`Overview`) prioritizes Operator Workspaces above a collapsible System Readiness section. Stock, order reservations, and immutable movement history belong directly to each product variant (single logical stock per variant without operational warehouse concepts; no separate `/inventory` or `/warehouses` routes). The `/api-keys` UI remains a separate follow-up workspace.
- **Theme Handling (`next-themes`):** Managed exclusively via `next-themes` with `attribute="class"`, `defaultTheme="system"`, `enableSystem`, `enableColorScheme`, `<meta name="color-scheme" content="light dark">`, and `:root { color-scheme: light dark; }`. Do not duplicate theme state in Zustand.
- **Internationalization (`next-intl`):** Cookie-driven (`NEXT_LOCALE`) with `Accept-Language` negotiation supporting `en` (default) and `pl` via type-safe catalogs (`messages/en.json`, `messages/pl.json`), ICU pluralization, dynamic `<html lang={locale}>`, and a Server Action `LocaleSwitcher` that preserves clean URLs.
- **Icons:** `lucide-react` with `aria-hidden="true"` on decorative icons.
- **React Server Components:** Default to RSC for layouts and pages; keep `"use client"` strictly at interactive leaves.

### Typed API Client & Data Fetching (TanStack Query v5):

- **Shared Contracts:** All request/response DTOs are imported directly from browser-safe `@openbase/contracts` and `@openbase/authorization`.
- **Error Normalization:** `ApiProblemError` normalizes RFC 9457 `application/problem+json` (including `invalidParams` and `correlationId`), unexpected JSON, non-JSON error bodies, network failures, timeouts, and `204 No Content`.
- **Query Keys:** Centralized key factory in `src/lib/query-keys.ts` for consistent cache invalidation.
- **Optimistic UI:** User actions (e.g., status transitions) update the UI optimistically and roll back cleanly on API error.

### Data Grid & Table Engine (TanStack Table v8):

- **Orders Inbox (`/orders`):** Standardized on `components/data-table/` with `useInfiniteQuery` cursor pagination (50 rows/page, explicit "Load more"), newest-first ordering by effective creation timestamp (`COALESCE(external_created_at, created_at) DESC, id DESC`, matching the Packing Station queue via `compareOrdersNewestFirst`), tight `select` + `expand` utility columns, plain-text order IDs with channel and batch-aggregated item/unit badges (`itemsCount`, `totalUnits`), controlled row selection keyed by stable order IDs across loaded pages, whole-row click toggling single-row inline expansion (`OrderExpandedRow` with lazy-loaded `Items` | `Shipping & Customer` | `History` tabs, protected by `isInteractiveEventTarget`), URL-driven filters (`status`, `paymentStatus`, `integrationId`, `createdFrom`, `createdTo`, debounced `search`), hydrated `shipment` summary column, visible right-edge `OrderRowActions` (`Pack`, primary forward status transition, `Download label`, explicit `Details` link to `/orders/[id]`, plus overflow menu for remaining transitions/tracking), and CSV export. Legacy `/orders?orderId=<id>` links redirect cleanly to `/orders/<id>`.
- **Order Detail Workspace (`/orders/[id]`):** Dedicated full-page workspace (`order-detail-workspace.tsx`) with a persistent Order Identity Header (order ID, integration badge, order & payment status badges, total gross, timestamps, visible `OrderStatusActions`, `Go to Packing`, and BFF label download only when `shipment.hasLabel === true`) and URL-synced tabs (`?tab=overview|items|shipping|history`, defaulting to a concise two-column `Overview` summary without duplicating full tab contents). Line items link directly to `/products/[productId]?variantId=[variantId]` when backed by a verified `inventory_reservations` relation, falling back to `/products?search=[sku]` otherwise. Variant reservations link directly to `/orders/[id]`.
- **Shared State Machine:** Single-order and batch transitions consume `ORDER_STATUS_TRANSITIONS`, `canTransitionOrderStatus`, `getAllowedBatchOrderTransitions`, and `MAX_BATCH_ORDER_STATUS_UPDATE` from `@openbase/contracts`.
- **Virtualization:** Introduce `@tanstack/react-virtual` only when real dataset rendering justifies it.

### Local Client State (Zustand):

- Lightweight persisted store (`src/stores/ui-store.ts`, key `openbase:ui:v1`) strictly for client UI preferences (sidebar collapsed state, sound feedback toggle) and future workstation session state (active picker session, selected row IDs, USB barcode buffer).

---

## 3. WMS & Packing Station Standards

1. **Packing Station (`/packing`, Stage 3a):**
   - Cursor-paginated packable order queue (`PAID` and `PACKED` via `useInfiniteQuery` with explicit "Load more") and manual order lookup by internal UUID (`getOrderDetail`) or external order ID (`listOrders`).
   - Read-only line-items workspace displaying product name, SKU, optional EAN, and required quantities with a direct `PAID -> PACKED` transition action (`Mark order as Packed`).
   - Package validation reuses `validateDispatchShipmentPackage` (`DispatchShipmentPackageSchema`) from `@openbase/contracts`, with the dispatch workflow decomposed into `shipment-dispatch-panel.tsx`, `shipment-dispatch-form.tsx`, and `shipment-dispatch-status.tsx`.
   - Shipment dispatch generates a logical `Idempotency-Key` (`crypto.randomUUID()`), reuses it across retries of the identical payload on transient failures, rotates it if package/courier inputs change after an error, polls `/api/proxy/v1/shipments/dispatches/:dispatchId` until `FAILED` or `PROCESSED` with a persisted `shipment` record (bounded 60s wait after outbox processing), and exposes `/api/proxy/v1/shipments/:orderId/label` only when a label is available.
2. **Acoustic Feedback:**
   - Synthesizes confirmation and error tones via Web Audio API gated by `useUiStore((s) => s.soundEnabled)` (`sound-feedback.ts`) on Packed and Shipment Dispatch outcomes, failing gracefully when `AudioContext` is unavailable or restricted.
3. **Thermal Label Print Automation:**
   - Seamless printing/downloading for local thermal label printers (InPost/DPD/DHL format 100x150mm / 4x6 inch) streamed exclusively through the same-origin BFF endpoint `/api/proxy/v1/shipments/:orderId/label`.

---

## 4. Integrations Administration & Deferred API Keys UI (Stage 3b)

1. **Integrations Management (`/integrations`):**
   - Connector overview table (`integrations-list.tsx`) using `h-9` muted headers (`bg-muted/40`), shared `QueryLoadingCard`, `QueryNoticeCard`, and `QueryErrorCard` states, token health badges for OAuth connectors, and consistent `size="sm"` visible action buttons.
   - Guided provider dialogs (`integration-form-dialog.tsx`) for `ALLEGRO` (1-click browser OAuth2 via `/v1/integrations/allegro/oauth/start` & `/exchange` -> `/integrations/allegro/callback`, plus collapsible manual credential fallback with `accessToken` and `refreshToken`), `INPOST` (`organizationId`, `token`, optional `baseUrl`, `webhookSecret`, and optional `config.senderAddress` for production shipments), and custom JSON providers, validating credentials via shared TypeBox helpers (`validateAllegroCredentials`, `validateInPostCredentials`) from `@openbase/contracts`, locking `type` for core providers (`ALLEGRO -> MARKETPLACE`, `INPOST -> COURIER`), and persisting `config.sandbox` resolved consistently at runtime via `resolveIntegrationBaseUrl`; edit mode separates general configuration/status updates from explicit credential rotation so leaving credentials blank/unrotated preserves encrypted vault secrets at rest.
   - Confirmation dialog (`deactivate-integration-dialog.tsx`) composed on `ConfirmActionDialog` calling `DELETE /api/proxy/v1/integrations/:id` and invalidating both `queryKeys.integrations.all()` and `queryKeys.orders.all()`.
   - On-demand order synchronization (`POST /api/proxy/v1/integrations/:id/sync`, history `GET /api/proxy/v1/integrations/:id/sync`, status `GET /api/proxy/v1/integrations/:id/sync/:syncRunId`) backed by durable `order_sync_runs` tracking on active `MARKETPLACE` connectors (in addition to automatic `INITIAL` `order_sync_runs` + `syncOrdersWorkflow` enqueue on marketplace creation). `IntegrationsManager` resumes active/failed runs across reloads, uses adaptive polling (`750ms` initially, `2000ms` steady-state, stopping immediately on `COMPLETED`/`FAILED`), displays live fetched/persisted/pages counters and sanitized `errorCode`/`errorMessage`, and invalidates integration and order queries only upon `COMPLETED`.
2. **Users & Access Management (`/settings/users`):**
   - Admin-only workspace (`users:read` / `users:write`) listing account users, role badges, status (`Active`, `Disabled`, `Pending setup`, `Temp password`), and last sign-in timestamps.
   - Creating a user defaults to generating a one-time 24-hour invite link (`/reset-password?token=...`, shown once in `OneTimeLinkDialog` with Copy button) or an optional temporary password (`mustChangePassword: true`).
   - Supports role/name editing, disabling/re-enabling accounts (with immediate session revocation and last-active-admin protection), and generating one-time 30-minute password reset links.
3. **API Keys Management (Follow-Up):**
   - Self-service API key management (`/api-keys` UI and `/v1/api-keys` CRUD endpoints) remains deferred to a dedicated follow-up milestone; the underlying `api_keys` table and `apps/api` API key auth remain active for machine-to-machine integrations.

---

## 5. Products Catalog & Channel Offers Workspaces (Phase 5)

1. **Products Catalog (`/products`, `/products/[id]`, & `/products/bulk-edit`):**
   - **Core vs. Variant Domain Separation:** `Product` is strictly a core container (`name`, `description`, `category`, `imageUrl`, `status`), while `ProductVariant` is the real sellable item owning `sku`, `ean`, pricing (`priceGross`, `currency`, `vatRate`), generic optional `KEY -> NAME -> VALUE` parameters (`attributes` JSONB `{ [normalizedKey]: { name, value } }`, starting empty without mandatory weight/dimension fields), variant stock counters (`onHand`, `reserved`, `sellable` respecting `safetyStock`), optional expiry tracking via virtual FIFO delivery lots (`inventory_lots`, `nearestExpiresAt`, `nearExpiryQuantity`), order reservations, immutable movement snapshots (`resultingOnHand`, `resultingReserved`, optional `expiresAt` on positive movements), and connected marketplace offers (`product_listings`). Every product retains at least one active variant, and initial variant stock records an `OPENING_BALANCE` movement (with optional `initialStockExpiresAt` when `initialStock > 0`).
   - Cursor-paginated catalog table (`products-catalog.tsx` + `products-table.tsx`) built on `components/data-table/` with URL-driven filters (`search`, `status`, `stockStatus`, `nearExpiry=true`, `integrationId`), a near-expiry (`<= 2 months` including already-expired stock) catalog alert banner with one-click filter toggle, tight `select` + `expand` columns, whole-row click toggling at most one expanded product at a time (`expandedProductId`), plain-text product titles (never row-click competing links), per-currency price ranges, summed `onHand`/`reserved`/`sellable`, urgent expiry badges, linked offer count, and an explicit right-edge `Edit` action link to `/products/[id]`, plus bulk archive/restore, bulk edit, and CSV export.
   - **Nested Variant Sub-Table & Level-3 Expansion (`product-expanded-row.tsx`):** Expanding a product renders a nested `DataTable` of its variants with single-row Level-3 expansion (`expandedVariantId` with inline `Offers` | `Stock & History` including `VariantLotsList` | `Parameters` tabs), non-clickable stock summary cell (`Adjust stock` is an explicit action), visible `>= 32px` inline `VariantRowActions` (`Adjust stock`, `Connect offer`, `Edit`, separated `Delete` with `ConfirmActionDialog`), and shared composable dialogs (`VariantFormDialog` wrapping `VariantFormFields`, `VariantOfferPickerDialog`, `VariantStockAdjustmentDialog` with conditional optional `expiresAt` input strictly when increasing stock).
   - **Product Detail Variant Workspace (`/products/[id]`, `product-editor.tsx`):** Composed from `ProductCoreCard` (product-only metadata) + near-expiry product notice (when applicable) + Master-Detail Active Variant Workspace synced via URL (`?variantId=&tab=details|stock|offers`, defaulting to `details`) with a persistent Active Variant Identity header (including `ExpiryBadge`), delegating cleanly to `VariantFormFields` (`Details & Parameters`), `VariantStockCounters` + `VariantLotsList` (clearly labeling migrated inherited lots as approximate opening stock rather than verified deliveries) + `VariantReservationsList` + `VariantMovementsSection` (`Stock & History`), and `VariantOffersList` (`Connected Offers` strictly scoped to the active variant with modal `VariantOfferPickerDialog`).
   - Spreadsheet-Style Bulk Editor (`/products/bulk-edit`, `bulk-edit-workspace.tsx`): Multi-row variant stock editor backed by `POST /v1/products/bulk-edit/preview` and `POST /v1/products/bulk-edit` with domain-separated permissions (`products:write` + `expectedUpdatedAt` vs `inventory:write` + `expectedStockVersion`), dirty-cell tracking, `beforeunload` guard, and conflict baseline resolution ("Server vs Yours").
2. **Channel Offers (`/marketplace-offers`):**
   - Pairing and sync workspace (`marketplace-offers-workspace.tsx`) built on `components/data-table/` with URL-driven filters (`integrationId`, `pairingStatus`, `syncStatus`, `search`), tight `select` + `expand` columns, plain-text offer titles, whole-row click toggling at most one inline expanded offer (`offer-expanded-row.tsx` with sync diagnostics and collapsible raw payload), direct deep-links to `/products/[productId]?variantId=[variantId]`, visible inline row actions, durable `marketplace_offer_sync_runs` polling with stale-run recovery, scoped auto-pairing, listing-level outbound stock sync, and bulk unpair with confirmation.
