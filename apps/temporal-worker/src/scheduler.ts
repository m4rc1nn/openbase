import {
  type Client,
  ScheduleOverlapPolicy,
  type ScheduleDescription,
  type ScheduleOptions,
  type ScheduleHandle,
} from "@temporalio/client";
import { and, eq, integrations, type DbClient } from "@openbase/database";
import type { SyncOrdersInput } from "./workflows/sync-orders";

export interface RegisterOrderSyncScheduleOptions {
  client: Client;
  integrationId: string;
  intervalMinutes?: number;
  cronExpression?: string;
  taskQueue?: string;
}

export interface ReconcileMarketplaceSchedulesOptions {
  client: Client;
  db: DbClient;
  intervalMinutes: number;
  taskQueue?: string;
}

function isScheduleAlreadyExistsError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const name = err.name.toLowerCase();
  const message = err.message.toLowerCase();
  return (
    name.includes("already") ||
    message.includes("already exists") ||
    message.includes("already running")
  );
}

function buildScheduleSpec(
  intervalMinutes?: number,
  cronExpression?: string,
): ScheduleOptions["spec"] {
  if (cronExpression) {
    return {
      cronExpressions: [cronExpression],
    };
  }
  const minutes = intervalMinutes ?? 5;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw new Error(
      `Invalid ORDER_SYNC_INTERVAL_MINUTES '${String(minutes)}': must be an integer between 1 and 1440.`,
    );
  }
  return {
    intervals: [{ every: `${minutes} minutes` }],
  };
}

function scheduleNeedsUpdate(
  description: ScheduleDescription,
  desiredSpec: ScheduleOptions["spec"],
  taskQueue: string,
): boolean {
  const currentIntervalMs = description.spec.intervals?.[0]?.every;
  const desiredEvery = desiredSpec.intervals?.[0]?.every;
  const desiredIntervalMs =
    typeof desiredEvery === "string" && desiredEvery.endsWith(" minutes")
      ? Number.parseInt(desiredEvery, 10) * 60_000
      : undefined;

  if (desiredIntervalMs !== undefined) {
    if (currentIntervalMs !== desiredIntervalMs) {
      return true;
    }
  }

  const desiredCron = desiredSpec.cronExpressions?.[0];
  if (desiredCron && (description.spec.calendars?.length ?? 0) === 0) {
    return true;
  }

  if (description.action.type === "startWorkflow") {
    if (description.action.taskQueue !== taskQueue) {
      return true;
    }
  }

  return false;
}

export async function registerOrderSyncSchedule(
  options: RegisterOrderSyncScheduleOptions,
): Promise<ScheduleHandle> {
  const {
    client,
    integrationId,
    intervalMinutes = 5,
    cronExpression,
    taskQueue = "openbase-main-queue",
  } = options;

  const scheduleId = `sync-orders-schedule:${integrationId}`;
  const input: SyncOrdersInput = {
    integrationId,
  };
  const spec = buildScheduleSpec(intervalMinutes, cronExpression);

  const scheduleOptions: ScheduleOptions = {
    scheduleId,
    spec,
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

  try {
    return await client.schedule.create(scheduleOptions);
  } catch (err: unknown) {
    if (!isScheduleAlreadyExistsError(err)) {
      throw err;
    }
    const handle = client.schedule.getHandle(scheduleId);
    const description = await handle.describe();
    if (scheduleNeedsUpdate(description, spec, taskQueue)) {
      await handle.update((current) => ({
        ...current,
        spec,
        action: scheduleOptions.action,
        policies: scheduleOptions.policies,
      }));
    }
    return handle;
  }
}

export async function deleteOrderSyncSchedule(
  client: Client,
  integrationId: string,
): Promise<void> {
  const scheduleId = `sync-orders-schedule:${integrationId}`;
  const handle = client.schedule.getHandle(scheduleId);
  try {
    await handle.delete();
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      err.message.toLowerCase().includes("not found")
    ) {
      return;
    }
    throw err;
  }
}

export async function reconcileMarketplaceSyncSchedules(
  options: ReconcileMarketplaceSchedulesOptions,
): Promise<number> {
  const activeMarketplaces = await options.db
    .select({ id: integrations.id })
    .from(integrations)
    .where(
      and(
        eq(integrations.type, "MARKETPLACE"),
        eq(integrations.status, "ACTIVE"),
      ),
    );

  let reconciled = 0;
  for (const integration of activeMarketplaces) {
    await registerOrderSyncSchedule({
      client: options.client,
      integrationId: integration.id,
      intervalMinutes: options.intervalMinutes,
      taskQueue: options.taskQueue,
    });
    reconciled += 1;
  }

  return reconciled;
}
