import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { syncShipmentTrackingWorkflow } from "../../src/workflows/sync-shipment-tracking";

describe("syncShipmentTrackingWorkflow", () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
  }, 30000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  it("orchestrates marketplace reconciliation and paginated carrier tracking without infinite loops", async () => {
    const { client, nativeConnection } = testEnv;

    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const mockReconcile = vi.fn().mockResolvedValue({
      errors: 0,
      hasMoreBackfill: false,
    });

    const mockSyncBatch = vi
      .fn()
      .mockResolvedValueOnce({
        checkedShipments: 2,
        updatedShipments: 1,
        deliveredOrders: 0,
        errors: 0,
        nextAfterShipmentId: "ship-2",
      })
      .mockResolvedValueOnce({
        checkedShipments: 1,
        updatedShipments: 1,
        deliveredOrders: 1,
        errors: 0,
      });

    const worker = await Worker.create({
      connection: nativeConnection,
      namespace: "default",
      taskQueue: "test-sync-tracking-queue",
      workflowsPath,
      activities: {
        reconcileMarketplaceTrackingActivity: mockReconcile,
        syncCarrierTrackingBatchActivity: mockSyncBatch,
      },
    });

    const result = await worker.runUntil(
      client.workflow.execute(syncShipmentTrackingWorkflow, {
        taskQueue: "test-sync-tracking-queue",
        workflowId: "test-sync-tracking-1",
        args: [{ accountId: "acc-1" }],
      }),
    );

    expect(mockReconcile).toHaveBeenCalledTimes(1);
    expect(mockSyncBatch).toHaveBeenCalledTimes(2);
    expect(mockSyncBatch).toHaveBeenNthCalledWith(1, {
      accountId: "acc-1",
      maxShipments: undefined,
      afterShipmentId: undefined,
    });
    expect(mockSyncBatch).toHaveBeenNthCalledWith(2, {
      accountId: "acc-1",
      maxShipments: undefined,
      afterShipmentId: "ship-2",
    });
    expect(result).toEqual({
      checkedShipments: 3,
      updatedShipments: 2,
      deliveredOrders: 1,
      errors: 0,
      hasMoreBackfill: false,
      nextAfterShipmentId: undefined,
    });
  }, 30000);
});
