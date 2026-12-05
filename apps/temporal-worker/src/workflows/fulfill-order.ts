import { proxyActivities } from "@temporalio/workflow";
import type * as activities from "../activities/index";
import type {
  CourierDimensions,
  CourierShipmentResult,
} from "../activities/shipments";

export interface FulfillOrderInput {
  orderId: string;
  packageIndex?: number;
  dimensions: CourierDimensions;
  courierIntegrationId?: string;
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
      "InvalidCodAmountError",
      "MarketplaceConflictError",
      "InvalidOrderStatusError",
      "AllegroShipmentScopeError",
      "UnsupportedDeliveryMethodError",
      "MissingSenderAddressError",
    ],
  },
});

export async function fulfillOrderWorkflow(
  input: FulfillOrderInput,
): Promise<FulfillOrderResult> {
  const packageIndex = input.packageIndex ?? 0;
  const idempotencyKey = `shipment:${input.orderId}:${packageIndex}`;

  let createdShipment: CourierShipmentResult | null = null;

  try {
    createdShipment = await createCourierShipmentActivity({
      orderId: input.orderId,
      packageIndex,
      idempotencyKey,
      dimensions: input.dimensions,
      courierIntegrationId: input.courierIntegrationId,
      courierProvider: input.courierProvider,
    });

    await persistShipmentDetailsActivity({
      orderId: input.orderId,
      shipment: createdShipment,
    });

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
    if (createdShipment) {
      try {
        await cancelCourierShipmentActivity({
          orderId: input.orderId,
          shipmentId: createdShipment.shipmentId,
          reason:
            "Downstream fulfillment failure: order persistence or marketplace status update failed.",
          courierIntegrationId: input.courierIntegrationId,
          courierProvider: input.courierProvider,
        });
      } catch (compensationError) {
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
