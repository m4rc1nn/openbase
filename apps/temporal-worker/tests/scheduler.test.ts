import { describe, it, expect, vi } from "vitest";
import {
  registerOrderSyncSchedule,
  deleteOrderSyncSchedule,
} from "../src/scheduler.js";
import { ScheduleOverlapPolicy, type Client } from "@temporalio/client";

describe("scheduler", () => {
  it("registers a recurring order synchronization schedule with SKIP overlap policy", async () => {
    const mockScheduleHandle = { id: "sync-orders-schedule:int-100" };
    const mockClient = {
      schedule: {
        create: vi.fn().mockResolvedValue(mockScheduleHandle),
      },
    } as unknown as Client;

    const handle = await registerOrderSyncSchedule({
      client: mockClient,
      integrationId: "int-100",
      cronExpression: "*/10 * * * *",
    });

    expect(handle).toBe(mockScheduleHandle);
    expect(mockClient.schedule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleId: "sync-orders-schedule:int-100",
        spec: {
          cronExpressions: ["*/10 * * * *"],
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
