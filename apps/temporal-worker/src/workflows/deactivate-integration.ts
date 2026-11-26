import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index";

export interface DeactivateIntegrationInput {
  integrationId: string;
  accountId: string;
  provider: string;
  deactivatedAt: string;
}

export interface DeactivateIntegrationResult {
  integrationId: string;
  scheduleDeleted: boolean;
}

const {
  deleteIntegrationScheduleActivity,
  recordIntegrationDeactivationAuditActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "2 seconds",
    maximumInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 4,
  },
});

export async function deactivateIntegrationWorkflow(
  input: DeactivateIntegrationInput,
): Promise<DeactivateIntegrationResult> {
  const { scheduleDeleted } = await deleteIntegrationScheduleActivity({
    integrationId: input.integrationId,
  });

  await recordIntegrationDeactivationAuditActivity({
    integrationId: input.integrationId,
    scheduleDeleted,
  });

  return {
    integrationId: input.integrationId,
    scheduleDeleted,
  };
}
