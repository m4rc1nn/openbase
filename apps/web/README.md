# OpenBase Operator Console (`apps/web`)

Next.js 16 App Router frontend and Backend-for-Frontend (BFF) for OpenBase.

## Architecture

- **Framework:** Next.js 16 + React 19 + Tailwind CSS v4 + `shadcn/ui` + TanStack Table v8 / Query v5.
- **BFF Proxy (`/api/proxy/[...path]`):** Forwards strictly allowlisted paths and HTTP methods to `OPENBASE_API_URL` (server-side only; never `NEXT_PUBLIC_API_URL`), validates `Origin`/`Sec-Fetch-Site` for CSRF protection, attaches `HttpOnly` session cookies, and streams single or batch 100x150 mm PDF shipping labels.
- **Auth BFF (`/api/auth/*`):** Manages first-install `/setup`, `/login`, `/reset-password`, `/change-password`, and session cookie lifecycle.
- **Workspaces:**
  - `/orders` and `/orders/[id]`: Multi-channel order inbox, verified COD guards, batch status actions, and batch 100x150 mm label printing.
  - `/packing`: Deadline-first + FIFO packing queue, item verification, Allegro WzA + direct courier fallback dispatch, 100x150 mm PDF printing, and picking lists.
  - `/products`, `/products/[id]`, `/products/bulk-edit`: Single-warehouse (`MAIN`) catalog and stock adjustments.
  - `/marketplace-offers`: Marketplace offer syncing and product variant pairing.
  - `/integrations`: Allegro OAuth2 and direct courier configuration.
  - `/settings/users`: Admin-only user and RBAC management.

## Local Development

Run from the repository root or inside `apps/web`:

```bash
pnpm --filter web dev
```

Required environment variables (configured automatically by `pnpm run env:setup` at repo root):

- `OPENBASE_API_URL`: Internal URL of `@openbase/api` (default `http://127.0.0.1:4001`).

## Quality Checks

```bash
pnpm --filter web check-types
pnpm --filter web lint
pnpm --filter web test
pnpm --filter web build
```
