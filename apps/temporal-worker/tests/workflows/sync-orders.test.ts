import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { syncOrdersWorkflow } from "../../src/workflows/sync-orders.js";
import { OrderStatus, PaymentStatus } from "@openbase/contracts";

describe("syncOrdersWorkflow", () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
  }, 30000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  it("orchestrates page-by-page order synchronization loop with durable cursor checkpoints", async () => {
    const { client, nativeConnection } = testEnv;

    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const mockFetchOrders = vi
      .fn()
      .mockResolvedValueOnce({
        orders: [
          {
            accountId: "acc-1",
            integrationId: "int-page-1",
            externalOrderId: "allegro-1",
            status: OrderStatus.PAID,
            paymentStatus: PaymentStatus.PAID,
            customerName: "Jan",
            customerEmail: "jan@example.com",
            deliveryAddress: {
              name: "Jan",
              street: "Prosta",
              buildingNumber: "1",
              postalCode: "00-001",
              city: "Warszawa",
              countryCode: "PL",
            },
            totalGross: 100,
            currency: "PLN",
            items: [],
          },
        ],
        nextCursor: "cursor-page-2",
      })
      .mockResolvedValueOnce({
        orders: [
          {
            accountId: "acc-1",
            integrationId: "int-page-1",
            externalOrderId: "allegro-2",
            status: OrderStatus.PAID,
            paymentStatus: PaymentStatus.PAID,
            customerName: "Anna",
            customerEmail: "anna@example.com",
            deliveryAddress: {
              name: "Anna",
              street: "Dluga",
              buildingNumber: "5",
              postalCode: "00-002",
              city: "Krakow",
              countryCode: "PL",
            },
            totalGross: 200,
            currency: "PLN",
            items: [],
          },
        ],
        nextCursor: undefined, // End of pagination
      });

    const mockPersistOrders = vi
      .fn()
      .mockResolvedValueOnce({ persistedCount: 1, insertedIds: ["uuid-1"] })
      .mockResolvedValueOnce({ persistedCount: 1, insertedIds: ["uuid-2"] });

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-sync-orders-queue",
      workflowsPath,
      activities: {
        fetchMarketplaceOrdersActivity: mockFetchOrders,
        persistOrdersActivity: mockPersistOrders,
      },
    });

    await worker.runUntil(async () => {
      const result = await client.workflow.execute(syncOrdersWorkflow, {
        workflowId: "test-sync-orders-wf-1",
        taskQueue: "test-sync-orders-queue",
        args: [{ integrationId: "int-page-1" }],
      });

      expect(result.integrationId).toBe("int-page-1");
      expect(result.totalFetched).toBe(2);
      expect(result.totalPages).toBe(2);
      expect(result.persistedCount).toBe(2);
      expect(typeof result.completedAt).toBe("string");
      expect(mockFetchOrders).toHaveBeenCalledTimes(2);
      expect(mockPersistOrders).toHaveBeenCalledTimes(2);
    });
  }, 30000);
});
