import {
  type Client,
  ScheduleAlreadyRunning,
  ScheduleNotFoundError,
  ScheduleOverlapPolicy,
  type ScheduleDescription,
  type ScheduleOptions,
  type ScheduleHandle,
} from "@temporalio/client";
import { and, eq, integrations, type DbClient } from "@openbase/database";
import type { SyncMarketplaceOffersInput } from "./workflows/sync-marketplace-offers";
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
  offerIntervalMinutes?: number;
  taskQueue?: string;
}

function isScheduleAlreadyExistsError(err: unknown): boolean {
  if (err instanceof ScheduleAlreadyRunning) {
    return true;
  }
  if (typeof err === "object" && err !== null && "code" in err) {
    return err.code === 6;
  }
  return false;
}

function buildScheduleSpec(
  intervalMinutes?: number,
  cronExpression?: string,
  envVarName = "ORDER_SYNC_INTERVAL_MINUTES",
): ScheduleOptions["spec"] {
  if (cronExpression) {
    return {
      cronExpressions: [cronExpression],
    };
  }
  const minutes = intervalMinutes ?? 5;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw new Error(
      `Invalid ${envVarName} '${String(minutes)}': must be an integer between 1 and 1440.`,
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

async function upsertIntervalSchedule(params: {
  client: Client;
  scheduleId: string;
  workflowType: string;
  workflowId: string;
  args: unknown[];
  spec: ScheduleOptions["spec"];
  taskQueue: string;
}): Promise<ScheduleHandle> {
  const {
    client,
    scheduleId,
    workflowType,
    workflowId,
    args,
    spec,
    taskQueue,
  } = params;

  const scheduleOptions: ScheduleOptions = {
    scheduleId,
    spec,
    action: {
      type: "startWorkflow",
      workflowType,
      args,
      taskQueue,
      workflowId,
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

  const input: SyncOrdersInput = { integrationId };
  return upsertIntervalSchedule({
    client,
    scheduleId: `sync-orders-schedule:${integrationId}`,
    workflowType: "syncOrdersWorkflow",
    workflowId: `sync-orders:${integrationId}`,
    args: [input],
    spec: buildScheduleSpec(
      intervalMinutes,
      cronExpression,
      "ORDER_SYNC_INTERVAL_MINUTES",
    ),
    taskQueue,
  });
}

export async function registerOfferSyncSchedule(
  options: RegisterOrderSyncScheduleOptions,
): Promise<ScheduleHandle> {
  const {
    client,
    integrationId,
    intervalMinutes = 10,
    cronExpression,
    taskQueue = "openbase-main-queue",
  } = options;

  const input: SyncMarketplaceOffersInput = { integrationId };
  return upsertIntervalSchedule({
    client,
    scheduleId: `sync-offers-schedule:${integrationId}`,
    workflowType: "syncMarketplaceOffersWorkflow",
    workflowId: `sync-offers:${integrationId}`,
    args: [input],
    spec: buildScheduleSpec(
      intervalMinutes,
      cronExpression,
      "ORDER_SYNC_INTERVAL_MINUTES",
    ),
    taskQueue,
  });
}

export interface RegisterTrackingSyncScheduleOptions {
  client: Client;
  intervalMinutes?: number;
  cronExpression?: string;
  taskQueue?: string;
}

export async function registerTrackingSyncSchedule(
  options: RegisterTrackingSyncScheduleOptions,
): Promise<ScheduleHandle> {
  const {
    client,
    intervalMinutes = 10,
    cronExpression,
    taskQueue = "openbase-main-queue",
  } = options;

  return upsertIntervalSchedule({
    client,
    scheduleId: "sync-shipment-tracking-schedule",
    workflowType: "syncShipmentTrackingWorkflow",
    workflowId: "sync-shipment-tracking",
    args: [{}],
    spec: buildScheduleSpec(
      intervalMinutes,
      cronExpression,
      "TRACKING_SYNC_INTERVAL_MINUTES",
    ),
    taskQueue,
  });
}

async function deleteScheduleById(
  client: Client,
  scheduleId: string,
): Promise<void> {
  const handle = client.schedule.getHandle(scheduleId);
  try {
    await handle.delete();
  } catch (err: unknown) {
    if (
      err instanceof ScheduleNotFoundError ||
      (typeof err === "object" &&
        err !== null &&
        "code" in err &&
        err.code === 5)
    ) {
      return;
    }
    throw err;
  }
}

export async function deleteOrderSyncSchedule(
  client: Client,
  integrationId: string,
): Promise<void> {
  return deleteScheduleById(client, `sync-orders-schedule:${integrationId}`);
}

export async function deleteOfferSyncSchedule(
  client: Client,
  integrationId: string,
): Promise<void> {
  return deleteScheduleById(client, `sync-offers-schedule:${integrationId}`);
}

export function resolveOfferSyncIntervalMinutes(
  orderIntervalMinutes: number,
  explicitOfferIntervalMinutes?: number,
): number {
  return explicitOfferIntervalMinutes ?? Math.max(10, orderIntervalMinutes * 2);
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

  const offerIntervalMinutes = resolveOfferSyncIntervalMinutes(
    options.intervalMinutes,
    options.offerIntervalMinutes,
  );

  let reconciled = 0;
  for (const integration of activeMarketplaces) {
    await registerOrderSyncSchedule({
      client: options.client,
      integrationId: integration.id,
      intervalMinutes: options.intervalMinutes,
      taskQueue: options.taskQueue,
    });
    await registerOfferSyncSchedule({
      client: options.client,
      integrationId: integration.id,
      intervalMinutes: offerIntervalMinutes,
      taskQueue: options.taskQueue,
    });
    reconciled += 1;
  }

  return reconciled;
}
