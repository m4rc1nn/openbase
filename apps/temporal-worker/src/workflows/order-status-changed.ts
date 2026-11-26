import { proxyActivities } from "@temporalio/workflow";
import type { OrderStatus, OrderStatusChangeOrigin } from "@openbase/contracts";
import type * as activities from "../activities/index";

export interface OrderStatusChangedInput {
  orderId: string;
  accountId: string;
  previousStatus: OrderStatus;
  newStatus: OrderStatus;
  origin?: OrderStatusChangeOrigin;
  correlationId?: string | null;
}

export interface OrderStatusChangedResult {
  orderId: string;
  propagated: boolean;
  reason: string;
}

const { propagateOrderStatusToMarketplaceActivity } = proxyActivities<
  typeof activities
>({
  startToCloseTimeout: "1 minute",
  retry: {
    initialInterval: "2 seconds",
    maximumInterval: "30 seconds",
    backoffCoefficient: 2,
    maximumAttempts: 3,
    nonRetryableErrorTypes: ["ApplicationFailure", "ContextUnavailableError"],
  },
});

export async function orderStatusChangedWorkflow(
  input: OrderStatusChangedInput,
): Promise<OrderStatusChangedResult> {
  const result = await propagateOrderStatusToMarketplaceActivity({
    orderId: input.orderId,
    accountId: input.accountId,
    previousStatus: input.previousStatus,
    newStatus: input.newStatus,
    origin: input.origin,
  });

  return {
    orderId: input.orderId,
    propagated: result.propagated,
    reason: result.reason,
  };
}
