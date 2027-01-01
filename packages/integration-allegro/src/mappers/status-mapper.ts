import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import type {
  AllegroCheckoutForm,
  AllegroFulfillmentStatus,
  AllegroOutboundFulfillmentStatus,
} from "../schemas/index";

export type AllegroFulfillmentMapping =
  | {
      readonly type: "UPDATE";
      readonly status: AllegroOutboundFulfillmentStatus;
    }
  | { readonly type: "SKIP"; readonly reason: string };

type RankedAllegroFulfillmentStatus = Exclude<
  AllegroFulfillmentStatus,
  "SUSPENDED"
>;

const FULFILLMENT_PROGRESS_RANK: Readonly<
  Record<RankedAllegroFulfillmentStatus, number>
> = {
  NEW: 0,
  PROCESSING: 1,
  READY_FOR_SHIPMENT: 2,
  READY_FOR_PICKUP: 3,
  SENT: 4,
  PICKED_UP: 5,
  RETURNED: 6,
  CANCELLED: 6,
};

function parseAllegroFulfillmentStatus(
  raw: string,
): AllegroFulfillmentStatus | null {
  switch (raw.trim().toUpperCase()) {
    case "NEW":
      return "NEW";
    case "PROCESSING":
      return "PROCESSING";
    case "READY_FOR_SHIPMENT":
      return "READY_FOR_SHIPMENT";
    case "READY_FOR_PICKUP":
      return "READY_FOR_PICKUP";
    case "SENT":
      return "SENT";
    case "PICKED_UP":
      return "PICKED_UP";
    case "CANCELLED":
      return "CANCELLED";
    case "SUSPENDED":
      return "SUSPENDED";
    case "RETURNED":
      return "RETURNED";
    default:
      return null;
  }
}

/**
 * Returns true if changing Allegro fulfillment from `currentStatus` to
 * `targetStatus` would regress an already-advanced fulfillment state.
 */
export function wouldRegressAllegroFulfillment(
  currentStatus: string | null | undefined,
  targetStatus: AllegroOutboundFulfillmentStatus,
): boolean {
  if (!currentStatus) {
    return false;
  }
  const parsed = parseAllegroFulfillmentStatus(currentStatus);
  if (!parsed || parsed === "SUSPENDED") {
    return false;
  }
  return (
    FULFILLMENT_PROGRESS_RANK[targetStatus] <= FULFILLMENT_PROGRESS_RANK[parsed]
  );
}

/**
 * Maps an OpenBase order status to an explicit Allegro outbound fulfillment
 * instruction. Returns SKIP for statuses that must not be written by sellers
 * (e.g. RETURNED is assigned automatically by Allegro on full refund).
 */
export function mapOrderStatusToAllegro(
  status: OrderStatus,
): AllegroFulfillmentMapping {
  switch (status) {
    case OrderStatus.NEW:
      return {
        type: "SKIP",
        reason:
          "NEW status does not trigger an outbound Allegro fulfillment update.",
      };
    case OrderStatus.PAID:
      return { type: "UPDATE", status: "PROCESSING" };
    case OrderStatus.PACKED:
      return { type: "UPDATE", status: "READY_FOR_SHIPMENT" };
    case OrderStatus.DISPATCHED:
      return { type: "UPDATE", status: "SENT" };
    case OrderStatus.DELIVERED:
      return {
        type: "SKIP",
        reason:
          "DELIVERED is tracked via carrier tracking and cannot be pushed as an Allegro fulfillment status.",
      };
    case OrderStatus.RETURNED:
      return {
        type: "SKIP",
        reason:
          "RETURNED is assigned automatically by Allegro on full refund and cannot be set by sellers.",
      };
    case OrderStatus.CANCELLED:
      return {
        type: "SKIP",
        reason:
          "CANCELLED is handled separately and must not be pushed as a generic fulfillment status.",
      };
  }
}

/**
 * Maps inbound Allegro checkout-form status + fulfillment status into OpenBase's
 * OrderStatus. Unknown future fulfillment values fall back gracefully to the
 * checkout-form status so synchronization never crashes.
 */
export function mapAllegroToOrderStatus(
  formStatus: AllegroCheckoutForm["status"],
  fulfillmentStatus?: string | null,
): OrderStatus {
  if (formStatus === "CANCELLED") {
    return OrderStatus.CANCELLED;
  }

  const parsedFulfillment = fulfillmentStatus
    ? parseAllegroFulfillmentStatus(fulfillmentStatus)
    : null;
  if (parsedFulfillment) {
    switch (parsedFulfillment) {
      case "CANCELLED":
        return OrderStatus.CANCELLED;
      case "RETURNED":
        return OrderStatus.RETURNED;
      case "PICKED_UP":
        return OrderStatus.DELIVERED;
      case "SENT":
        return OrderStatus.DISPATCHED;
      case "READY_FOR_SHIPMENT":
      case "READY_FOR_PICKUP":
        return OrderStatus.PACKED;
      case "SUSPENDED":
      case "PROCESSING":
      case "NEW":
        break;
    }
  }

  switch (formStatus) {
    case "READY_FOR_PROCESSING":
      return OrderStatus.PAID;
    case "BOUGHT":
    case "FILLED_IN":
      return OrderStatus.NEW;
  }
}

export function sumAllegroCodBookedAmount(
  codBookedPayments: AllegroCheckoutForm["codBookedPayments"],
): number {
  if (!Array.isArray(codBookedPayments) || codBookedPayments.length === 0) {
    return 0;
  }

  let total = 0;
  for (const entry of codBookedPayments) {
    const amount = Number.parseFloat(entry.paidAmount?.amount ?? "0");
    if (Number.isFinite(amount) && amount > 0) {
      total += amount;
    }
  }
  return total;
}

export function mapAllegroPaymentStatus(
  payment: AllegroCheckoutForm["payment"],
  codBookedPayments?: AllegroCheckoutForm["codBookedPayments"],
): PaymentStatus {
  const normalizedType = payment?.type?.trim().toUpperCase();
  const paidAmount = Number.parseFloat(payment?.paidAmount?.amount ?? "0");
  const hasPositivePaidAmount = Number.isFinite(paidAmount) && paidAmount > 0;

  if (normalizedType === "CASH_ON_DELIVERY") {
    const codBookedAmount = sumAllegroCodBookedAmount(codBookedPayments);
    if (
      codBookedAmount > 0 ||
      (Boolean(payment?.finishedAt) && hasPositivePaidAmount)
    ) {
      return PaymentStatus.PAID;
    }
    return PaymentStatus.CASH_ON_DELIVERY;
  }

  if (!payment?.finishedAt) {
    return PaymentStatus.UNPAID;
  }
  return hasPositivePaidAmount ? PaymentStatus.PAID : PaymentStatus.UNPAID;
}
