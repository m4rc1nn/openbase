import {
  DeliveryStatus,
  IntegrationStatus,
  InventoryMovementType,
  OrderStatus,
  PaymentStatus,
  ProductStatus,
} from "@openbase/contracts";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";

const TONE_CLASSES: Record<StatusTone, string> = {
  success:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  warning:
    "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  danger: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300",
  info: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
  neutral: "border-border bg-muted text-muted-foreground",
};

const DOT_CLASSES: Record<StatusTone, string> = {
  success: "bg-emerald-600 dark:bg-emerald-400",
  warning: "bg-amber-600 dark:bg-amber-400",
  danger: "bg-red-600 dark:bg-red-400",
  info: "bg-blue-600 dark:bg-blue-400",
  neutral: "bg-muted-foreground",
};

export function mapOrderStatusTone(status: OrderStatus): StatusTone {
  switch (status) {
    case OrderStatus.NEW:
      return "neutral";
    case OrderStatus.PAID:
      return "info";
    case OrderStatus.PACKED:
      return "warning";
    case OrderStatus.DISPATCHED:
      return "success";
    case OrderStatus.DELIVERED:
      return "success";
    case OrderStatus.CANCELLED:
      return "danger";
    case OrderStatus.RETURNED:
      return "neutral";
  }
}

export function mapPaymentStatusTone(status: PaymentStatus): StatusTone {
  switch (status) {
    case PaymentStatus.PAID:
      return "success";
    case PaymentStatus.CASH_ON_DELIVERY:
      return "info";
    case PaymentStatus.UNPAID:
      return "warning";
    case PaymentStatus.PARTIALLY_REFUNDED:
      return "info";
    case PaymentStatus.REFUNDED:
      return "neutral";
  }
}

export const KNOWN_SHIPMENT_STATUSES = [
  "CREATED",
  "IN_TRANSIT",
  "DELIVERED",
  "CANCELLED",
] as const;

export type KnownShipmentStatus = (typeof KNOWN_SHIPMENT_STATUSES)[number];

export function isKnownShipmentStatus(
  status: string,
): status is KnownShipmentStatus {
  return KNOWN_SHIPMENT_STATUSES.some((item) => item === status);
}

export function mapShipmentStatusTone(status: string): StatusTone {
  switch (status) {
    case "CREATED":
      return "info";
    case "IN_TRANSIT":
      return "warning";
    case "DELIVERED":
      return "success";
    case "CANCELLED":
      return "danger";
    default:
      return "neutral";
  }
}

export function mapIntegrationStatusTone(
  status: IntegrationStatus,
): StatusTone {
  switch (status) {
    case IntegrationStatus.ACTIVE:
      return "success";
    case IntegrationStatus.INACTIVE:
      return "neutral";
    case IntegrationStatus.ERROR:
      return "danger";
  }
}

export function mapProductStatusTone(status: ProductStatus): StatusTone {
  switch (status) {
    case ProductStatus.ACTIVE:
      return "success";
    case ProductStatus.ARCHIVED:
      return "neutral";
  }
}

export function mapDeliveryStatusTone(status: DeliveryStatus): StatusTone {
  switch (status) {
    case DeliveryStatus.DRAFT:
      return "info";
    case DeliveryStatus.RECEIVED:
      return "success";
  }
}

export type OfferSyncDisplayStatus =
  "SYNCED" | "PENDING" | "FAILED" | "DISABLED";

export function mapOfferSyncStatusTone(
  status: OfferSyncDisplayStatus,
): StatusTone {
  switch (status) {
    case "SYNCED":
      return "success";
    case "PENDING":
      return "warning";
    case "FAILED":
      return "danger";
    case "DISABLED":
      return "neutral";
  }
}

export type OfferLinkDisplayStatus = "LINKED" | "UNLINKED" | "CONFLICT";

export function mapOfferLinkStatusTone(
  status: OfferLinkDisplayStatus,
): StatusTone {
  switch (status) {
    case "LINKED":
      return "success";
    case "UNLINKED":
      return "neutral";
    case "CONFLICT":
      return "warning";
  }
}

export function mapInventoryMovementTone(
  type: InventoryMovementType,
): StatusTone {
  switch (type) {
    case InventoryMovementType.RECEIPT:
    case InventoryMovementType.RETURN:
      return "success";
    case InventoryMovementType.OPENING_BALANCE:
    case InventoryMovementType.RESERVATION:
      return "info";
    case InventoryMovementType.RELEASE:
      return "warning";
    case InventoryMovementType.DISPATCH:
      return "neutral";
    case InventoryMovementType.ADJUSTMENT:
      return "warning";
  }
}

export interface StatusBadgeProps {
  readonly label: string;
  readonly tone?: StatusTone;
  readonly showDot?: boolean;
  readonly className?: string;
}

export function StatusBadge({
  label,
  tone = "neutral",
  showDot = true,
  className,
}: StatusBadgeProps) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5 font-medium whitespace-nowrap tabular-nums",
        TONE_CLASSES[tone],
        className,
      )}
    >
      {showDot ? (
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full", DOT_CLASSES[tone])}
        />
      ) : null}
      <span>{label}</span>
    </Badge>
  );
}
