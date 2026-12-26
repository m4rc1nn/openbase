import { describe, it, expect, vi } from "vitest";
import {
  registerOrderSyncSchedule,
  deleteOrderSyncSchedule,
  reconcileMarketplaceSyncSchedules,
} from "../src/scheduler";
import {
  ScheduleAlreadyRunning,
  ScheduleOverlapPolicy,
  type Client,
} from "@temporalio/client";
import type { DbClient } from "@openbase/database";

describe("scheduler", () => {
  it("registers a recurring order synchronization schedule with interval and SKIP overlap policy", async () => {
    const mockScheduleHandle = { id: "sync-orders-schedule:int-100" };
    const mockClient = {
      schedule: {
        create: vi.fn().mockResolvedValue(mockScheduleHandle),
      },
    } as unknown as Client;

    const handle = await registerOrderSyncSchedule({
      client: mockClient,
      integrationId: "int-100",
      intervalMinutes: 5,
    });

    expect(handle).toBe(mockScheduleHandle);
    expect(mockClient.schedule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleId: "sync-orders-schedule:int-100",
        spec: {
          intervals: [{ every: "5 minutes" }],
        },
        action: expect.objectContaining({
          type: "startWorkflow",
          workflowType: "syncOrdersWorkflow",
          args: [{ integrationId: "int-100" }],
          workflowId: "sync-orders:int-100",
        }),
        policies: {
          overlap: ScheduleOverlapPolicy.SKIP,
        },
      }),
    );
  });

  it("reconciles existing schedule when interval changes", async () => {
    const alreadyExistsErr = new ScheduleAlreadyRunning(
      "Schedule already exists",
      "sync-orders-schedule:int-100",
    );

    const updateMock = vi.fn().mockResolvedValue(undefined);
    const mockHandle = {
      describe: vi.fn().mockResolvedValue({
        spec: { intervals: [{ every: 15 * 60_000 }] },
        action: { type: "startWorkflow", taskQueue: "openbase-main-queue" },
      }),
      update: updateMock,
    };

    const mockClient = {
      schedule: {
        create: vi.fn().mockRejectedValue(alreadyExistsErr),
        getHandle: vi.fn().mockReturnValue(mockHandle),
      },
    } as unknown as Client;

    await registerOrderSyncSchedule({
      client: mockClient,
      integrationId: "int-100",
      intervalMinutes: 5,
    });

    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it("reconciles all active marketplace integrations at startup", async () => {
    const createMock = vi.fn().mockResolvedValue({ id: "handle" });
    const mockClient = {
      schedule: { create: createMock },
    } as unknown as Client;

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([{ id: "int-1" }, { id: "int-2" }]),
        }),
      }),
    } as unknown as DbClient;

    const count = await reconcileMarketplaceSyncSchedules({
      client: mockClient,
      db: mockDb,
      intervalMinutes: 5,
      taskQueue: "openbase-main-queue",
    });

    expect(count).toBe(2);
    expect(createMock).toHaveBeenCalledTimes(4);
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleId: "sync-orders-schedule:int-1",
      }),
    );
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleId: "sync-offers-schedule:int-1",
        action: expect.objectContaining({
          workflowType: "syncMarketplaceOffersWorkflow",
          workflowId: "sync-offers:int-1",
        }),
      }),
    );
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleId: "sync-orders-schedule:int-2",
      }),
    );
    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleId: "sync-offers-schedule:int-2",
      }),
    );
  });

  it("deletes an existing order synchronization schedule", async () => {
    const mockDelete = vi.fn().mockResolvedValue(undefined);
    const mockClient = {
      schedule: {
        getHandle: vi.fn().mockReturnValue({
          delete: mockDelete,
        }),
      },
    } as unknown as Client;

    await deleteOrderSyncSchedule(mockClient, "int-200");

    expect(mockClient.schedule.getHandle).toHaveBeenCalledWith(
      "sync-orders-schedule:int-200",
    );
    expect(mockDelete).toHaveBeenCalled();
  });
});
