import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { syncInventoryWorkflow } from "../../src/workflows/sync-inventory.js";

describe("syncInventoryWorkflow", () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
  }, 30000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  it("chunks inventory items into batches and executes stock push", async () => {
    const { client, nativeConnection } = testEnv;

    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const mockPushStock = vi
      .fn()
      .mockResolvedValueOnce({ pushedCount: 2, skippedCount: 0 })
      .mockResolvedValueOnce({ pushedCount: 1, skippedCount: 1 });

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-sync-inventory-queue",
      workflowsPath,
      activities: {
        pushInventoryStockActivity: mockPushStock,
      },
    });

    await worker.runUntil(async () => {
      const result = await client.workflow.execute(syncInventoryWorkflow, {
        workflowId: "test-sync-inventory-wf",
        taskQueue: "test-sync-inventory-queue",
        args: [
          {
            integrationId: "int-inventory-1",
            batchSize: 2, // Force small batch size to test chunking
            items: [
              { sku: "SKU-1", stock: 10, version: 1 },
              { sku: "SKU-2", stock: 20, version: 1 },
              { sku: "SKU-3", stock: 30, version: 1 },
              { sku: "SKU-4", stock: 40, version: 0 },
            ],
          },
        ],
      });

      expect(result.integrationId).toBe("int-inventory-1");
      expect(result.totalItems).toBe(4);
      expect(result.pushedCount).toBe(3);
      expect(result.skippedCount).toBe(1);
      expect(typeof result.completedAt).toBe("string");
      expect(mockPushStock).toHaveBeenCalledTimes(2);
    });
  }, 30000);
});
