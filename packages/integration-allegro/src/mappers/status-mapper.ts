import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import type {
  AllegroCheckoutForm,
  AllegroFulfillmentStatus,
} from "../schemas/index.js";

export function mapOrderStatusToAllegro(
  status: OrderStatus,
): AllegroFulfillmentStatus {
  switch (status) {
    case OrderStatus.PACKED:
      return "READY_FOR_SHIPMENT";
    case OrderStatus.DISPATCHED:
      return "SENT";
    case OrderStatus.CANCELLED:
      return "CANCELLED";
    default:
      return "PROCESSING";
  }
}

export function mapAllegroToOrderStatus(
  formStatus: AllegroCheckoutForm["status"],
): OrderStatus {
  switch (formStatus) {
    case "CANCELLED":
      return OrderStatus.CANCELLED;
    case "READY_FOR_PROCESSING":
      return OrderStatus.PAID;
    default:
      return OrderStatus.NEW;
  }
}

export function mapAllegroPaymentStatus(
  payment: AllegroCheckoutForm["payment"],
): PaymentStatus {
  if (!payment?.finishedAt) {
    return PaymentStatus.UNPAID;
  }
  const amount = parseFloat(payment.paidAmount?.amount || "0");
  return amount > 0 ? PaymentStatus.PAID : PaymentStatus.UNPAID;
}
