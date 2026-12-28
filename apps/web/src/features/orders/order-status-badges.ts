import { OrderStatus, PaymentStatus } from "@openbase/contracts";

const PAID_FULFILLMENT_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  OrderStatus.PAID,
  OrderStatus.PACKED,
  OrderStatus.DISPATCHED,
  OrderStatus.DELIVERED,
]);

/**
 * Hides redundant `PAID` payment badges on orders whose fulfillment status
 * already implies payment, while keeping `UNPAID`, `REFUNDED`, and non-paid
 * lifecycle states visible.
 */
export function shouldShowPaymentStatusBadge(
  orderStatus: OrderStatus,
  paymentStatus: PaymentStatus,
): boolean {
  if (
    paymentStatus === PaymentStatus.PAID &&
    PAID_FULFILLMENT_ORDER_STATUSES.has(orderStatus)
  ) {
    return false;
  }
  return true;
}
