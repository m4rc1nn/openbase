import { OrderStatus } from "@openbase/contracts";
import { UnprocessableEntityError } from "../errors/domain-errors";

export const ORDER_STATUS_TRANSITIONS: Readonly<
  Record<OrderStatus, readonly OrderStatus[]>
> = {
  [OrderStatus.NEW]: [OrderStatus.PAID, OrderStatus.CANCELLED],
  [OrderStatus.PAID]: [OrderStatus.PACKED, OrderStatus.CANCELLED],
  [OrderStatus.PACKED]: [OrderStatus.DISPATCHED, OrderStatus.CANCELLED],
  [OrderStatus.DISPATCHED]: [OrderStatus.RETURNED],
  [OrderStatus.CANCELLED]: [],
  [OrderStatus.RETURNED]: [],
};

export function canTransitionOrderStatus(
  currentStatus: OrderStatus,
  nextStatus: OrderStatus,
): boolean {
  return ORDER_STATUS_TRANSITIONS[currentStatus].includes(nextStatus);
}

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
