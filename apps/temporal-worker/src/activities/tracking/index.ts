import { getActivityContext, type ActivityContext } from "../context";
import {
  reconcileAllegroFulfillmentStatuses,
  reconcileMarketplaceTracking,
  reconcileMarketplaceTrackingActivity,
} from "./allegro-reconciliation";
import {
  syncCarrierTrackingBatch,
  syncCarrierTrackingBatchActivity,
} from "./carrier-tracking";
import {
  mapCarrierTrackingToShipmentStatus,
  type ReconcileMarketplaceTrackingInput,
  type ReconcileMarketplaceTrackingResult,
  type SyncableShipmentStatus,
  type SyncCarrierTrackingBatchInput,
  type SyncCarrierTrackingBatchResult,
  type SyncShipmentTrackingInput,
  type SyncShipmentTrackingResult,
} from "./shared";

export {
  mapCarrierTrackingToShipmentStatus,
  reconcileAllegroFulfillmentStatuses,
  reconcileMarketplaceTracking,
  reconcileMarketplaceTrackingActivity,
  syncCarrierTrackingBatch,
  syncCarrierTrackingBatchActivity,
  type ReconcileMarketplaceTrackingInput,
  type ReconcileMarketplaceTrackingResult,
  type SyncableShipmentStatus,
  type SyncCarrierTrackingBatchInput,
  type SyncCarrierTrackingBatchResult,
  type SyncShipmentTrackingInput,
  type SyncShipmentTrackingResult,
};

export async function syncShipmentTracking(
  context: ActivityContext,
  input: SyncShipmentTrackingInput = {},
): Promise<SyncShipmentTrackingResult> {
  const reconcileResult = await reconcileMarketplaceTracking(context, {
    accountId: input.accountId,
  });
  const trackingResult = await syncCarrierTrackingBatch(context, {
    accountId: input.accountId,
    maxShipments: input.maxShipments,
    afterShipmentId: input.afterShipmentId,
  });

  return {
    checkedShipments: trackingResult.checkedShipments,
    updatedShipments: trackingResult.updatedShipments,
    deliveredOrders: trackingResult.deliveredOrders,
    errors: reconcileResult.errors + trackingResult.errors,
    hasMoreBackfill: reconcileResult.hasMoreBackfill,
    nextAfterShipmentId: trackingResult.nextAfterShipmentId,
  };
}

export async function syncShipmentTrackingActivity(
  input: SyncShipmentTrackingInput = {},
): Promise<SyncShipmentTrackingResult> {
  return syncShipmentTracking(getActivityContext(), input);
}
