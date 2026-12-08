import { continueAsNew, proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index";
import type {
  SyncShipmentTrackingInput,
  SyncShipmentTrackingResult,
} from "../activities/tracking";

const MAX_BATCHES_PER_RUN = 10;
const MAX_CONTINUATIONS = 5;

export interface SyncShipmentTrackingWorkflowInput extends SyncShipmentTrackingInput {
  readonly continuationCount?: number;
  readonly skipReconcile?: boolean;
}

const {
  reconcileMarketplaceTrackingActivity,
  syncCarrierTrackingBatchActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  heartbeatTimeout: "1 minute",
  retry: {
    initialInterval: "5 seconds",
    maximumInterval: "1 minute",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: [
      "DatabaseUnavailableError",
      "VaultUnavailableError",
      "RegistryUnavailableError",
    ],
  },
});

export async function syncShipmentTrackingWorkflow(
  input: SyncShipmentTrackingWorkflowInput = {},
): Promise<SyncShipmentTrackingResult> {
  let checkedShipments = 0;
  let updatedShipments = 0;
  let deliveredOrders = 0;
  let errors = 0;
  let hasMoreBackfill = false;

  if (!input.skipReconcile) {
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
      const reconcileResult = await reconcileMarketplaceTrackingActivity({
        accountId: input.accountId,
      });
      errors += reconcileResult.errors;
      hasMoreBackfill = reconcileResult.hasMoreBackfill;
      if (!hasMoreBackfill) {
        break;
      }
    }
  }

  let afterShipmentId = input.afterShipmentId;
  for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
    const trackingResult = await syncCarrierTrackingBatchActivity({
      accountId: input.accountId,
      maxShipments: input.maxShipments,
      afterShipmentId,
    });
    checkedShipments += trackingResult.checkedShipments;
    updatedShipments += trackingResult.updatedShipments;
    deliveredOrders += trackingResult.deliveredOrders;
    errors += trackingResult.errors;

    if (!trackingResult.nextAfterShipmentId) {
      afterShipmentId = undefined;
      break;
    }
    afterShipmentId = trackingResult.nextAfterShipmentId;
  }

  const continuationCount = input.continuationCount ?? 0;
  if (
    (hasMoreBackfill || afterShipmentId) &&
    continuationCount < MAX_CONTINUATIONS
  ) {
    await continueAsNew<typeof syncShipmentTrackingWorkflow>({
      accountId: input.accountId,
      maxShipments: input.maxShipments,
      afterShipmentId,
      skipReconcile: !hasMoreBackfill,
      continuationCount: continuationCount + 1,
    });
  }

  return {
    checkedShipments,
    updatedShipments,
    deliveredOrders,
    errors,
    hasMoreBackfill,
    nextAfterShipmentId: afterShipmentId,
  };
}
