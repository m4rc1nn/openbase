import { continueAsNew, proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index";
import type {
  SyncShipmentTrackingInput,
  SyncShipmentTrackingResult,
} from "../activities/tracking";

const MAX_BATCHES_PER_RUN = 10;

const { syncShipmentTrackingActivity } = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  heartbeatTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    maximumInterval: "1 minute",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: [
      "ApplicationFailure",
      "DatabaseUnavailableError",
      "VaultUnavailableError",
      "RegistryUnavailableError",
    ],
  },
});

export async function syncShipmentTrackingWorkflow(
  input: SyncShipmentTrackingInput = {},
): Promise<SyncShipmentTrackingResult> {
  let checkedShipments = 0;
  let updatedShipments = 0;
  let deliveredOrders = 0;
  let errors = 0;

  for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
    const result = await syncShipmentTrackingActivity(input);
    checkedShipments += result.checkedShipments;
    updatedShipments += result.updatedShipments;
    deliveredOrders += result.deliveredOrders;
    errors += result.errors;

    if (!result.hasMoreBackfill) {
      return {
        checkedShipments,
        updatedShipments,
        deliveredOrders,
        errors,
        hasMoreBackfill: false,
      };
    }
  }

  await continueAsNew<typeof syncShipmentTrackingWorkflow>(input);
  return {
    checkedShipments,
    updatedShipments,
    deliveredOrders,
    errors,
    hasMoreBackfill: true,
  };
}
