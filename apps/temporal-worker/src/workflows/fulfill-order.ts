import { proxyActivities, workflowInfo } from "@temporalio/workflow";
import type * as activities from "../activities/index";
import type {
  CourierDimensions,
  CourierPackageInput,
  CourierShipmentResult,
} from "../activities/shipments";

export interface FulfillOrderInput {
  orderId: string;
  packageIndex?: number;
  dimensions: CourierDimensions;
  packages?: readonly CourierPackageInput[];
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
  recordShipmentDispatchFailureActivity,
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
      "InvalidWzaLinkError",
      "CourierAccountMismatchError",
      "CourierIneligibleError",
      "TooManyPackagesError",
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
      dispatchWorkflowId: workflowInfo().workflowId,
      dimensions: input.dimensions,
      ...(input.packages ? { packages: input.packages } : {}),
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
      shipmentSource: createdShipment.source,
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
    if (createdShipment && createdShipment.createdByOperation) {
      try {
        await cancelCourierShipmentActivity({
          orderId: input.orderId,
          shipmentId: createdShipment.shipmentId,
          reason:
            "Downstream fulfillment failure: order persistence or marketplace status update failed.",
          courierIntegrationId: input.courierIntegrationId,
          courierProvider: input.courierProvider,
          source: createdShipment.source,
          createdByOperation: createdShipment.createdByOperation,
          createdShipmentIds: createdShipment.createdShipmentIds,
          dispatchIdempotencyKey: idempotencyKey,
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

    const rootError =
      error instanceof Error && "cause" in error && error.cause instanceof Error
        ? error.cause
        : error;
    const errorMessage =
      rootError instanceof Error ? rootError.message : String(rootError);

    try {
      await recordShipmentDispatchFailureActivity({
        orderId: input.orderId,
        workflowId: workflowInfo().workflowId,
        errorMessage,
      });
    } catch {
      // Best-effort outbox status update: never mask the primary fulfillment error.
    }

    throw error;
  }
}
