import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { syncOrdersWorkflow } from "../../src/workflows/sync-orders";

describe("syncOrdersWorkflow", () => {
  let testEnv: TestWorkflowEnvironment;

  beforeAll(async () => {
    testEnv = await TestWorkflowEnvironment.createTimeSkipping();
  }, 30000);

  afterAll(async () => {
    await testEnv?.teardown();
  });

  it("orchestrates single-activity page-by-page sync without passing order payloads into workflow history", async () => {
    const { client, nativeConnection } = testEnv;

    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const mockStartRun = vi.fn().mockResolvedValue({
      syncRunId: "sync-run-1",
      skipped: false,
    });

    const mockSyncPage = vi
      .fn()
      .mockResolvedValueOnce({
        fetchedCount: 2,
        persistedCount: 2,
        nextCursor: "100",
        hasMore: true,
        resolvedSinceIso: "2026-12-01T00:00:00.000Z",
        alreadyRecorded: false,
        metrics: { allegroApiMs: 120, dbPersistMs: 30, pageTotalMs: 150 },
      })
      .mockResolvedValueOnce({
        fetchedCount: 1,
        persistedCount: 1,
        nextCursor: undefined,
        hasMore: false,
        resolvedSinceIso: "2026-12-01T00:00:00.000Z",
        alreadyRecorded: false,
        metrics: { allegroApiMs: 90, dbPersistMs: 20, pageTotalMs: 110 },
      });

    const mockMarkSynced = vi.fn().mockResolvedValue(undefined);
    const mockCompleteRun = vi.fn().mockResolvedValue(undefined);
    const mockFailRun = vi.fn().mockResolvedValue(undefined);
    const mockEnsureSchedule = vi.fn().mockResolvedValue(undefined);

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-sync-orders-queue",
      workflowsPath,
      activities: {
        startOrderSyncRunActivity: mockStartRun,
        syncOrdersPageActivity: mockSyncPage,
        markIntegrationSyncedActivity: mockMarkSynced,
        completeOrderSyncRunActivity: mockCompleteRun,
        failOrderSyncRunActivity: mockFailRun,
        ensureOrderSyncScheduleActivity: mockEnsureSchedule,
      },
    });

    await worker.runUntil(async () => {
      const result = await client.workflow.execute(syncOrdersWorkflow, {
        workflowId: "test-sync-orders-wf-1",
        taskQueue: "test-sync-orders-queue",
        args: [{ integrationId: "int-page-1", syncRunId: "sync-run-1" }],
      });

      expect(result.integrationId).toBe("int-page-1");
      expect(result.syncRunId).toBe("sync-run-1");
      expect(result.totalFetched).toBe(3);
      expect(result.totalPages).toBe(2);
      expect(result.persistedCount).toBe(3);
      expect(typeof result.completedAt).toBe("string");
      expect(mockSyncPage).toHaveBeenCalledTimes(2);
      expect(mockSyncPage).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          integrationId: "int-page-1",
          syncRunId: "sync-run-1",
          pageIndex: 0,
        }),
      );
      expect(mockSyncPage).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          integrationId: "int-page-1",
          syncRunId: "sync-run-1",
          sinceIso: "2026-12-01T00:00:00.000Z",
          cursor: "100",
          pageIndex: 1,
        }),
      );
      expect(mockEnsureSchedule).not.toHaveBeenCalled();
      expect(mockMarkSynced).toHaveBeenCalledTimes(1);
      expect(mockCompleteRun).toHaveBeenCalledWith({ syncRunId: "sync-run-1" });
      expect(mockFailRun).not.toHaveBeenCalled();
    });
  }, 30000);

  it("skips cleanly without error when scheduled run overlaps an active manual run", async () => {
    const { client, nativeConnection } = testEnv;

    const workflowsPath = fileURLToPath(
      new URL("../../dist/workflows/index.js", import.meta.url),
    );

    const mockStartRun = vi.fn().mockResolvedValue({
      syncRunId: undefined,
      skipped: true,
    });
    const mockSyncPage = vi.fn();

    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: "test-sync-orders-skip-queue",
      workflowsPath,
      activities: {
        startOrderSyncRunActivity: mockStartRun,
        syncOrdersPageActivity: mockSyncPage,
        markIntegrationSyncedActivity: vi.fn(),
        completeOrderSyncRunActivity: vi.fn(),
        failOrderSyncRunActivity: vi.fn(),
        ensureOrderSyncScheduleActivity: vi.fn(),
      },
    });

    await worker.runUntil(async () => {
      const result = await client.workflow.execute(syncOrdersWorkflow, {
        workflowId: "test-sync-orders-wf-skip",
        taskQueue: "test-sync-orders-skip-queue",
        args: [{ integrationId: "int-page-1" }],
      });

      expect(result.skipped).toBe(true);
      expect(result.totalPages).toBe(0);
      expect(mockSyncPage).not.toHaveBeenCalled();
    });
  }, 30000);
});
