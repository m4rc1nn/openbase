# 06 - Frontend Architecture & WMS UX Standards

## 1. Application Role & Characteristics

The frontend (`apps/web`) is an **intensive e-commerce operations dashboard and warehouse workstation (WMS)**. It is built using **Next.js 16 (App Router), React 19, Tailwind CSS, and TypeScript**.

It must satisfy three distinct user personas:

1. **Store Manager / E-commerce Specialist:** Managing listings, order statuses, marketplace mappings, and courier accounts. Needs rich filters, dense data tables, and batch actions.
2. **Warehouse Operator (Pick & Pack):** Rapidly scanning barcodes on physical packages, verifying order contents, and printing thermal labels. Needs 100% keyboard/scanner operation, high contrast, audio feedback, and zero mouse dependency.
3. **Admin / Developer:** Configuring webhooks, viewing system health, inspecting Temporal workflow failures, and checking API rate limits.

---

## 2. Core UI & State Architecture

### UI Component System:

- **Tailwind CSS + shadcn/ui (Radix UI primitives):** Accessible, composable, themeable (dark and light mode).
- **Icons:** `lucide-react`.

### Data Grid & Table Engine (TanStack Table v8):

- **Virtualization:** All large tables (Orders, Products, Logs) MUST use `@tanstack/react-virtual` to support rendering 500+ items without DOM bloat.
- **Persistent State:** Filter, column order, and column visibility preferences must persist in local storage.
- **Batch Selection:** Global checkbox state supporting "Select all on page", "Select all matching filter (X total)", and sticky action bars.

### Data Fetching & Caching (TanStack Query v5):

- **Server Cache:** Fetching API data via TanStack Query.
- **Optimistic UI:** User actions (e.g., clicking "Mark as Paid", "Change Status to Packed") must update the UI immediately with optimistic cache updates, rolling back gracefully on API error.
- **Realtime Sync:** Fastify SSE (Server-Sent Events) or WebSockets feed updates into Query Client cache invalidation (`queryClient.invalidateQueries(...)`).

### Local State (Zustand):

- Lightweight stores for UI state: active warehouse picker session, audio sound effects toggle, selected row IDs, and USB barcode buffer.

---

## 3. WMS & Barcode Scanner Integration Standards

1. **Global Keyboard Interceptor:**
   - Barcode scanners act as rapid virtual keyboard inputs terminating with an `Enter` key.
   - The UI must intercept rapid sequential keystrokes (typically <50ms between characters) to detect barcode scans even when the cursor is not focused on an input element.
2. **Acoustic Feedback:**
   - Success sound: Short high-pitch chime on valid SKU/EAN scan.
   - Error sound: Distinct low-pitch buzzer on wrong item, duplicate scan, or order mismatch.
3. **Thermal Label Print Automation:**
   - Seamless printing to local thermal label printers (InPost/DPD/DHL format 100x150mm / 4x6 inch) via browser print dialog, PDF auto-open, or local print bridge.
