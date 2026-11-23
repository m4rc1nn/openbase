import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index.js";
import type {
  CourierDimensions,
  CourierShipmentResult,
} from "../activities/shipments.js";

export interface FulfillOrderInput {
  orderId: string;
  packageIndex?: number;
  dimensions: CourierDimensions;
  courierProvider?: string;
}

export interface FulfillOrderResult {
  orderId: string;
  shipmentId: string;
  trackingNumber: string;
  trackingUrl: string;
  carrier: string;
  completedAt: string;
}

const {
  createCourierShipmentActivity,
  persistShipmentDetailsActivity,
  updateMarketplaceFulfillmentActivity,
  cancelCourierShipmentActivity,
  recordCompensationFailureActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "2 minutes",
  retry: {
    initialInterval: "2 seconds",
    maximumInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: [
      "ApplicationFailure",
      "OrderNotFoundError",
      "CourierNotFoundError",
      "UnsupportedCourierError",
      "IntegrationNotFoundError",
      "UnsupportedMarketplaceError",
    ],
  },
});

export async function fulfillOrderWorkflow(
  input: FulfillOrderInput,
): Promise<FulfillOrderResult> {
  const packageIndex = input.packageIndex ?? 0;
  // Stable idempotency key derived deterministically from orderId and packageIndex
  const idempotencyKey = `shipment:${input.orderId}:${packageIndex}`;

  let createdShipment: CourierShipmentResult | null = null;

  try {
    // Step 1: Create shipment with stable courier idempotency key
    createdShipment = await createCourierShipmentActivity({
      orderId: input.orderId,
      packageIndex,
      idempotencyKey,
      dimensions: input.dimensions,
      courierProvider: input.courierProvider,
    });

    // Step 2: Persist shipment details and update status to PACKED
    await persistShipmentDetailsActivity({
      orderId: input.orderId,
      shipment: createdShipment,
    });

    // Step 3: Update marketplace fulfillment status to DISPATCHED
    await updateMarketplaceFulfillmentActivity({
      orderId: input.orderId,
      trackingNumber: createdShipment.trackingNumber,
      carrier: createdShipment.carrier,
    });

    return {
      orderId: input.orderId,
      shipmentId: createdShipment.shipmentId,
      trackingNumber: createdShipment.trackingNumber,
      trackingUrl: createdShipment.trackingUrl,
      carrier: createdShipment.carrier,
      completedAt: new Date().toISOString(),
    };
  } catch (error) {
    // Saga compensation pipeline
    if (createdShipment) {
      try {
        await cancelCourierShipmentActivity({
          orderId: input.orderId,
          shipmentId: createdShipment.shipmentId,
          reason:
            "Downstream fulfillment failure: order persistence or marketplace status update failed.",
          courierProvider: input.courierProvider,
        });
      } catch (compensationError) {
        // Explicitly record compensation failure for operator reconciliation
        await recordCompensationFailureActivity({
          orderId: input.orderId,
          shipmentId: createdShipment.shipmentId,
          error:
            compensationError instanceof Error
              ? compensationError.message
              : String(compensationError),
          occurredAt: new Date().toISOString(),
        });
      }
    }

    throw error;
  }
}
