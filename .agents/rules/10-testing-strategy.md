# 10 - Testing Strategy and Quality Gates

## 1. Testing Philosophy

OpenBase is a mission-critical platform where order data loss, duplicate shipments, or failed webhook deliveries cause immediate real-world financial damage to merchants.

Testing is not an afterthought; it is a mandatory gate for every feature, fix, and connector.

---

## 2. Test Pyramid and Tooling

### A. Unit Testing (Vitest)

- Scope: Pure functions, tax calculations, package dimension calculations, barcode formatting, and state machines.
- Execution speed: Must execute in milliseconds without external network dependencies.
- Location: Co-located with source code as `*.test.ts`.

### B. Fastify Route and Schema Integration Testing (`fastify.inject`)

- Scope: Testing REST endpoints and webhook receivers without opening real TCP network ports.
- Verifications:
  - TypeBox schema validation rejection (HTTP 400 with RFC 7807 problem details).
  - Authentication and RBAC token enforcement (HTTP 401/403).
  - Business error response mapping.

```typescript
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { buildApp } from "../src/app";
import { loadEnv } from "../src/config/env";

describe("POST /api/v1/orders", () => {
  it("rejects invalid order payload with 400 problem details", async () => {
    const app = await buildApp(loadEnv());
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/orders",
      payload: { invalidField: true },
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.type).toBe("urn:problem-type:validation");
    await app.close();
  });
});
```

---

## 3. Temporal Workflow and Activity Testing (`@temporalio/testing`)

- Scope: Testing workflow determinism, activity retries, timeouts, and saga rollbacks.
- Mechanism: Utilize `TestWorkflowEnvironment.createTimeSkipping()` to test multi-hour or multi-day workflows in milliseconds.

```typescript
import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { fulfillOrderWorkflow } from "./fulfill-order";

describe("fulfillOrderWorkflow", () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
  });

  afterAll(async () => {
    await testEnv.teardown();
  });

  it("triggers compensation when invoice generation fails", async () => {
    const { client, nativeConnection } = testEnv;
    const mockCancelShipment = vi.fn().mockResolvedValue(undefined);

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-queue",
      workflowsPath: require.resolve("./fulfill-order"),
      activities: {
        createShipment: vi.fn().mockResolvedValue({
          shipmentId: "ship-1",
          trackingNumber: "TRK123",
        }),
        createInvoice: vi
          .fn()
          .mockRejectedValue(new Error("Invoice service down")),
        cancelShipment: mockCancelShipment,
        updateStatus: vi.fn(),
      },
    });

    await expect(
      worker.runUntil(
        client.workflow.execute(fulfillOrderWorkflow, {
          workflowId: "test-saga-failure",
          taskQueue: "test-queue",
          args: [
            { orderId: "ord-1", courierId: "inpost", generateInvoice: true },
          ],
        }),
      ),
    ).rejects.toThrow();

    expect(mockCancelShipment).toHaveBeenCalledWith({ shipmentId: "ship-1" });
  });
});
```

---

## 4. Integration Connector Testing (Recorded Fixtures)

- Scope: Testing marketplace and courier API adapters (Allegro, InPost, DPD, DHL, Fakturownia).
- Prohibition: Never make live API calls during automated CI/CD test runs.
- Standard: Use recorded JSON fixtures representing realistic external API responses and real webhook payloads.
- Test Cases Required:
  1. Valid payload parses into standard OpenBase entities.
  2. Malformed or partial external responses fail gracefully.
  3. Webhook HMAC signature verification succeeds for valid signatures and rejects invalid/tampered signatures.
  4. HTTP 429 rate limits trigger retry/backoff.

### C. Frontend & BFF Testing (`apps/web`, Vitest + Testing Library)

- Scope: Operator workflows (`/orders`, `/orders/[id]`, `/packing`), BFF proxy allowlist/auth enforcement, COD/deadline/queue helpers, and accessibility/readability checks.
- UX Acceptance Gate ("50-Year-Old Operator Test"): Every UI change on operator screens must be verified for plain Polish/English labels without technical jargon, zero unguarded destructive actions, single-action clarity for shipping/label printing (100x150 mm PDF), and readability at 125% display scaling.

### D. Required Domain Integration Scenarios

Every change to order lifecycle, inventory, COD, or shipping must maintain passing tests for:

1. Shipment activity/workflow retries and idempotent deduplication (no duplicate labels or double stock deduction).
2. Exact-once inventory fulfillment (`PACKED` -> `DISPATCHED` on carrier handoff, never on label creation alone) and no automatic stock restoration on `RETURNED`.
3. COD outstanding-amount calculation (shipping, discounts, partial payments, currency) and fail-closed dispatch blocking when unverified.
4. Marketplace cancellation conflict guards, RBAC scope enforcement, and concurrent operations.

---

## 5. Mandatory Verification Gates

Before reporting any code task complete, the agent must verify:

1. `pnpm run test` (All unit and integration tests pass)
2. `pnpm run check-types` (Zero TypeScript errors)
3. `pnpm run lint` (Zero ESLint warnings)
4. `pnpm run format` (Prettier clean)

### Picking and delivery documents

Cover per-unit scanning, rejected codes, component quantities, packing guards, gross price ranges and partial receipts. A receipt retry must retain its key for unchanged lines. Verify print isolation for delivery orders. With DATABASE_URL set to a migrated disposable database, run `pnpm run test:integration` and `RUN_PG_INTEGRATION=true pnpm --filter @openbase/api run test tests/services/delivery-orders.integration.test.ts`. Check timestamp ties, unique order numbers, partial and full receipts, duplicate request handling and the stock balance after an excessive receipt is refused.

## Stocktakes and manual orders

Set RUN_PG_INTEGRATION=true and DATABASE_URL to a disposable migrated PostgreSQL database to exercise tests/routes/v1/stock-operations.test.ts in apps/api. Verify draft isolation, stale counts, shortage rollback, retries, release and dispatch. The test creates a dedicated account.
