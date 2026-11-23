import {
  type Client,
  ScheduleOverlapPolicy,
  type ScheduleOptions,
  type ScheduleHandle,
} from "@temporalio/client";
import type { SyncOrdersInput } from "./workflows/sync-orders.js";

export interface RegisterOrderSyncScheduleOptions {
  client: Client;
  integrationId: string;
  cronExpression?: string;
  taskQueue?: string;
}

export async function registerOrderSyncSchedule(
  options: RegisterOrderSyncScheduleOptions,
): Promise<ScheduleHandle> {
  const {
    client,
    integrationId,
    cronExpression = "*/15 * * * *",
    taskQueue = "openbase-main-queue",
  } = options;

  const scheduleId = `sync-orders-schedule:${integrationId}`;

  const input: SyncOrdersInput = {
    integrationId,
  };

  const scheduleOptions: ScheduleOptions = {
    scheduleId,
    spec: {
      cronExpressions: [cronExpression],
    },
    action: {
      type: "startWorkflow",
      workflowType: "syncOrdersWorkflow",
      args: [input],
      taskQueue,
      workflowId: `sync-orders:${integrationId}`,
    },
    policies: {
      overlap: ScheduleOverlapPolicy.SKIP,
    },
  };

  return client.schedule.create(scheduleOptions);
}

export async function deleteOrderSyncSchedule(
  client: Client,
  integrationId: string,
): Promise<void> {
  const scheduleId = `sync-orders-schedule:${integrationId}`;
  const handle = client.schedule.getHandle(scheduleId);
  await handle.delete();
}
