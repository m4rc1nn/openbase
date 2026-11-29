import { ApplicationFailure } from "@temporalio/activity";
import { auditLogs, eq, integrations } from "@openbase/database";
import { deleteOfferSyncSchedule, deleteOrderSyncSchedule } from "../scheduler";
import { getActivityContext, type ActivityContext } from "./context";

export interface DeactivateIntegrationActivityInput {
  integrationId: string;
}

function isScheduleNotFoundError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const msg = err.message.toLowerCase();
  const name = err.name.toLowerCase();
  return (
    name.includes("notfound") ||
    msg.includes("not found") ||
    msg.includes("does not exist")
  );
}

export async function deleteIntegrationSchedule(
  context: ActivityContext,
  input: DeactivateIntegrationActivityInput,
): Promise<{ scheduleDeleted: boolean }> {
  if (!context.getTemporalClient) {
    return { scheduleDeleted: false };
  }

  const client = await context.getTemporalClient();
  try {
    await deleteOrderSyncSchedule(client, input.integrationId);
    await deleteOfferSyncSchedule(client, input.integrationId);
    return { scheduleDeleted: true };
  } catch (err: unknown) {
    if (isScheduleNotFoundError(err)) {
      return { scheduleDeleted: false };
    }
    throw err;
  } finally {
    await client.connection.close().catch(() => undefined);
  }
}

export async function recordIntegrationDeactivationAudit(
  context: ActivityContext,
  input: DeactivateIntegrationActivityInput & { scheduleDeleted: boolean },
): Promise<void> {
  const { db } = context;
  if (!db) {
    throw ApplicationFailure.nonRetryable(
      "Database unavailable in recordIntegrationDeactivationAudit.",
      "DatabaseUnavailableError",
    );
  }

  const [integration] = await db
    .select({
      id: integrations.id,
      accountId: integrations.accountId,
      provider: integrations.provider,
    })
    .from(integrations)
    .where(eq(integrations.id, input.integrationId))
    .limit(1);

  if (!integration) {
    return;
  }

  await db.insert(auditLogs).values({
    accountId: integration.accountId,
    actorId: "temporal-worker",
    actorType: "WORKFLOW",
    action: "INTEGRATION_SCHEDULE_DEACTIVATED",
    resource: "integration",
    resourceId: integration.id,
    changes: {
      provider: integration.provider,
      scheduleDeleted: input.scheduleDeleted,
    },
  });
}

export async function deleteIntegrationScheduleActivity(
  input: DeactivateIntegrationActivityInput,
): Promise<{ scheduleDeleted: boolean }> {
  return deleteIntegrationSchedule(getActivityContext(), input);
}

export async function recordIntegrationDeactivationAuditActivity(
  input: DeactivateIntegrationActivityInput & { scheduleDeleted: boolean },
): Promise<void> {
  return recordIntegrationDeactivationAudit(getActivityContext(), input);
}
