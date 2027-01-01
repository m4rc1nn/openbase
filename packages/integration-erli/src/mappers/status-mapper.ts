import { OrderStatus, PaymentStatus } from "@openbase/contracts";
import type {
  ErliExternalParcelStatus,
  ErliExternalShipmentVendor,
  ErliOrder,
  ErliSellerStatus,
} from "../schemas/index";

export type ErliStatusMapping =
  | { readonly type: "UPDATE"; readonly status: ErliSellerStatus }
  | { readonly type: "SKIP"; readonly reason: string };

const ERLI_SELLER_STATUS_RANK: Readonly<Record<ErliSellerStatus, number>> = {
  created: 0,
  unknown: 0,
  readyToProcess: 1,
  inProgress: 2,
  sent: 3,
  readyToPickup: 4,
  received: 5,
  returningToSender: 5,
  returned: 6,
  canceled: 6,
};

function parseErliSellerStatus(raw: string): ErliSellerStatus | null {
  switch (raw.trim()) {
    case "created":
      return "created";
    case "canceled":
      return "canceled";
    case "readyToProcess":
      return "readyToProcess";
    case "inProgress":
      return "inProgress";
    case "sent":
      return "sent";
    case "readyToPickup":
      return "readyToPickup";
    case "received":
      return "received";
    case "returned":
      return "returned";
    case "returningToSender":
      return "returningToSender";
    case "unknown":
      return "unknown";
    default:
      return null;
  }
}

/**
 * Returns true if changing Erli sellerStatus from `currentStatus` to
 * `targetStatus` would regress an already-advanced fulfillment state.
 */
export function wouldRegressErliSellerStatus(
  currentStatus: string,
  targetStatus: ErliSellerStatus,
): boolean {
  const current = parseErliSellerStatus(currentStatus);
  if (!current) {
    return false;
  }
  return (
    ERLI_SELLER_STATUS_RANK[targetStatus] <= ERLI_SELLER_STATUS_RANK[current]
  );
}

export function mapOrderStatusToErliParcelStatus(
  status: OrderStatus,
): ErliExternalParcelStatus {
  switch (status) {
    case OrderStatus.NEW:
    case OrderStatus.PAID:
    case OrderStatus.PACKED:
      return "readyToSend";
    case OrderStatus.DISPATCHED:
      return "sent";
    case OrderStatus.DELIVERED:
      return "delivered";
    case OrderStatus.CANCELLED:
      return "canceled";
    case OrderStatus.RETURNED:
      return "returned";
  }
}

const MANUAL_STATUS_VENDORS: ReadonlySet<ErliExternalShipmentVendor> = new Set([
  "ownTransport",
  "selfPickup",
  "ambroExpress",
  "pekaes",
  "tntExpress",
  "schenker",
  "dsv",
  "dts",
  "geis",
  "fedex",
  "jasFBG",
  "patronService",
  "raben",
  "rhenus",
  "rohligSuus",
  "hellmann",
  "derKurier",
]);

export function mapErliToOrderStatus(
  orderStatus: ErliOrder["status"],
  sellerStatus: string,
): OrderStatus {
  if (orderStatus === "cancelled") {
    return OrderStatus.CANCELLED;
  }
  if (orderStatus === "returned") {
    return OrderStatus.RETURNED;
  }

  const parsedSeller = parseErliSellerStatus(sellerStatus);
  if (parsedSeller) {
    switch (parsedSeller) {
      case "canceled":
        return OrderStatus.CANCELLED;
      case "returned":
        return OrderStatus.RETURNED;
      case "received":
        return OrderStatus.DELIVERED;
      case "sent":
      case "readyToPickup":
      case "returningToSender":
        return OrderStatus.DISPATCHED;
      case "inProgress":
        return OrderStatus.PACKED;
      case "created":
      case "readyToProcess":
      case "unknown":
        break;
    }
  }

  switch (orderStatus) {
    case "purchased":
      return OrderStatus.PAID;
    case "pending":
      return OrderStatus.NEW;
  }
}

export function mapErliPaymentStatus(order: ErliOrder): PaymentStatus {
  const paymentCompleted = order.payment?.status?.toUpperCase() === "COMPLETED";

  if (order.delivery.cod) {
    return paymentCompleted
      ? PaymentStatus.PAID
      : PaymentStatus.CASH_ON_DELIVERY;
  }

  if (order.status === "purchased" || paymentCompleted) {
    return PaymentStatus.PAID;
  }

  return PaymentStatus.UNPAID;
}

export function mapOrderStatusToErli(status: OrderStatus): ErliStatusMapping {
  switch (status) {
    case OrderStatus.NEW:
      return {
        type: "SKIP",
        reason: "NEW status does not trigger an outbound Erli status update.",
      };
    case OrderStatus.PAID:
      return { type: "UPDATE", status: "readyToProcess" };
    case OrderStatus.PACKED:
      return { type: "UPDATE", status: "inProgress" };
    case OrderStatus.DISPATCHED:
      return { type: "UPDATE", status: "sent" };
    case OrderStatus.CANCELLED:
      return { type: "UPDATE", status: "canceled" };
    case OrderStatus.DELIVERED:
      return {
        type: "SKIP",
        reason:
          "DELIVERED is tracked via carrier tracking, not pushed to Erli.",
      };
    case OrderStatus.RETURNED:
      return {
        type: "SKIP",
        reason: "RETURNED is managed by Erli returns flow.",
      };
  }
}

export function mapCarrierToErliVendor(
  carrier?: string | null,
): ErliExternalShipmentVendor {
  const normalized = carrier?.trim().toUpperCase() ?? "";
  switch (normalized) {
    case "INPOST":
      return "inpost";
    case "DPD":
      return "dpd";
    case "DHL":
      return "dhl";
    case "UPS":
      return "ups";
    case "GLS":
      return "gls";
    case "ORLEN":
    case "ORLEN_PACZKA":
      return "orlen";
    case "POCZTA_POLSKA":
      return "pocztaPolska";
    case "POCZTEX":
    case "POCZTEX24":
      return "pocztex24";
    case "FEDEX":
      return "fedex";
    case "SCHENKER":
      return "schenker";
    case "RABEN":
      return "raben";
    case "RHENUS":
      return "rhenus";
    case "DSV":
      return "dsv";
    case "DTS":
      return "dts";
    case "GEIS":
      return "geis";
    case "TNT":
    case "TNT_EXPRESS":
      return "tntExpress";
    case "PEKAES":
      return "pekaes";
    case "AMBRO":
    case "AMBRO_EXPRESS":
      return "ambroExpress";
    case "SELF_PICKUP":
      return "selfPickup";
    default:
      return "ownTransport";
  }
}

export function vendorRequiresManualStatus(
  vendor: ErliExternalShipmentVendor,
): boolean {
  return MANUAL_STATUS_VENDORS.has(vendor);
}
