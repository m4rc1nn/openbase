import {
  ORDER_STATUS_TRANSITIONS,
  canTransitionOrderStatus,
  getAllowedBatchOrderTransitions,
  type OrderStatus,
} from "@openbase/contracts";
import { UnprocessableEntityError } from "../errors/domain-errors";

export {
  ORDER_STATUS_TRANSITIONS,
  canTransitionOrderStatus,
  getAllowedBatchOrderTransitions,
};

export function assertValidOrderTransition(
  currentStatus: OrderStatus,
  nextStatus: OrderStatus,
): void {
  if (!canTransitionOrderStatus(currentStatus, nextStatus)) {
    const allowed = ORDER_STATUS_TRANSITIONS[currentStatus];
    const allowedLabel = allowed.length > 0 ? allowed.join(", ") : "none";
    throw new UnprocessableEntityError(
      `Cannot transition order from '${currentStatus}' to '${nextStatus}'. Allowed next statuses: ${allowedLabel}.`,
    );
  }
}
