import { OrderStatus } from "./orders";

export const MAX_BATCH_ORDER_STATUS_UPDATE = 100;

export const ORDER_STATUS_TRANSITIONS: Readonly<
  Record<OrderStatus, readonly OrderStatus[]>
> = {
  [OrderStatus.NEW]: [OrderStatus.PAID, OrderStatus.CANCELLED],
  [OrderStatus.PAID]: [OrderStatus.PACKED, OrderStatus.CANCELLED],
  [OrderStatus.PACKED]: [OrderStatus.DISPATCHED, OrderStatus.CANCELLED],
  [OrderStatus.DISPATCHED]: [OrderStatus.DELIVERED, OrderStatus.RETURNED],
  [OrderStatus.DELIVERED]: [OrderStatus.RETURNED],
  [OrderStatus.CANCELLED]: [],
  [OrderStatus.RETURNED]: [],
};

export function canTransitionOrderStatus(
  currentStatus: OrderStatus,
  nextStatus: OrderStatus,
): boolean {
  return ORDER_STATUS_TRANSITIONS[currentStatus].includes(nextStatus);
}

/**
 * Returns the intersection of allowed next statuses across all selected order statuses.
 * Returns an empty array when the selection is empty or when no common transition exists.
 */
export function getAllowedBatchOrderTransitions(
  statuses: readonly OrderStatus[],
): readonly OrderStatus[] {
  if (statuses.length === 0) {
    return [];
  }

  const uniqueStatuses = [...new Set(statuses)];
  const [first, ...rest] = uniqueStatuses;
  if (!first) {
    return [];
  }

  const baseAllowed = ORDER_STATUS_TRANSITIONS[first];
  if (rest.length === 0) {
    return [...baseAllowed];
  }

  return baseAllowed.filter((candidate) =>
    rest.every((status) =>
      ORDER_STATUS_TRANSITIONS[status].includes(candidate),
    ),
  );
}
