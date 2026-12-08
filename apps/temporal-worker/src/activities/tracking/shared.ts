import { Context } from "@temporalio/activity";
import { mapCarrierTrackingToShipmentStatus as mapNormalizedTrackingStatus } from "@openbase/contracts";

export type SyncableShipmentStatus = "IN_TRANSIT" | "DELIVERED";

export interface SyncShipmentTrackingInput {
  readonly accountId?: string;
  readonly maxShipments?: number;
  readonly afterShipmentId?: string;
}

export interface SyncShipmentTrackingResult {
  readonly checkedShipments: number;
  readonly updatedShipments: number;
  readonly deliveredOrders: number;
  readonly errors: number;
  readonly hasMoreBackfill: boolean;
  readonly nextAfterShipmentId?: string;
}

export interface ReconcileMarketplaceTrackingInput {
  readonly accountId?: string;
}

export interface ReconcileMarketplaceTrackingResult {
  readonly errors: number;
  readonly hasMoreBackfill: boolean;
}

export interface SyncCarrierTrackingBatchInput {
  readonly accountId?: string;
  readonly maxShipments?: number;
  readonly afterShipmentId?: string;
}

export interface SyncCarrierTrackingBatchResult {
  readonly checkedShipments: number;
  readonly updatedShipments: number;
  readonly deliveredOrders: number;
  readonly errors: number;
  readonly nextAfterShipmentId?: string;
}

/**
 * Maps a raw carrier tracking status string and delivery flag into an OpenBase
 * shipment status (`IN_TRANSIT` or `DELIVERED`), or `null` if unchanged/pending.
 */
export function mapCarrierTrackingToShipmentStatus(
  trackingStatus: string,
  isDelivered: boolean,
): SyncableShipmentStatus | null {
  return mapNormalizedTrackingStatus("CREATED", trackingStatus, isDelivered);
}

export function tryHeartbeat(details?: unknown): void {
  try {
    Context.current().heartbeat(details);
  } catch {
    // Heartbeat throws when activities are invoked directly in unit tests.
  }
}

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let idx = 0; idx < items.length; idx += size) {
    chunks.push(items.slice(idx, idx + size));
  }
  return chunks;
}
