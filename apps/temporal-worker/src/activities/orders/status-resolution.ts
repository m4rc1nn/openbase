import pino from "pino";
import { Context } from "@temporalio/activity";
import { sanitizeErrorMessage } from "@openbase/security";
import { OrderStatus, type OrderMetadata } from "@openbase/contracts";
import type {
  InboundStatusResolution,
  MarketplaceConflictWarning,
} from "./types";

export const OVERLAP_BUFFER_MS = 5 * 60 * 1000;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const ordersActivityLogger = pino({ name: "temporal-worker:orders" });

const OMS_PROTECTED_STATUSES: ReadonlySet<OrderStatus> = new Set([
  OrderStatus.PACKED,
  OrderStatus.DISPATCHED,
  OrderStatus.DELIVERED,
  OrderStatus.RETURNED,
]);

const ORDER_STATUS_BY_KEY: Readonly<Record<string, OrderStatus>> = {
  [OrderStatus.NEW]: OrderStatus.NEW,
  [OrderStatus.PAID]: OrderStatus.PAID,
  [OrderStatus.PACKED]: OrderStatus.PACKED,
  [OrderStatus.DISPATCHED]: OrderStatus.DISPATCHED,
  [OrderStatus.DELIVERED]: OrderStatus.DELIVERED,
  [OrderStatus.CANCELLED]: OrderStatus.CANCELLED,
  [OrderStatus.RETURNED]: OrderStatus.RETURNED,
};

export function resolveInboundOrderStatus(
  existingStatus: string,
  incomingStatus: OrderStatus,
  nowIso: string = new Date().toISOString(),
): InboundStatusResolution {
  const normalizedKey = existingStatus.trim().toUpperCase();
  const existing = ORDER_STATUS_BY_KEY[normalizedKey];

  if (!existing) {
    return { status: incomingStatus, changed: true };
  }

  if (existing === incomingStatus) {
    return { status: incomingStatus, changed: false };
  }

  if (OMS_PROTECTED_STATUSES.has(existing)) {
    if (incomingStatus === OrderStatus.CANCELLED) {
      return {
        status: existing,
        changed: false,
        conflict: {
          type: "MARKETPLACE_CANCELLATION_CONFLICT",
          existingStatus: existing,
          incomingStatus,
          detectedAt: nowIso,
        },
      };
    }
    if (
      existing === OrderStatus.PACKED &&
      (incomingStatus === OrderStatus.DISPATCHED ||
        incomingStatus === OrderStatus.DELIVERED)
    ) {
      return { status: incomingStatus, changed: true };
    }
    if (
      existing === OrderStatus.DISPATCHED &&
      (incomingStatus === OrderStatus.DELIVERED ||
        incomingStatus === OrderStatus.RETURNED)
    ) {
      return { status: incomingStatus, changed: true };
    }
    if (
      existing === OrderStatus.DELIVERED &&
      incomingStatus === OrderStatus.RETURNED
    ) {
      return { status: incomingStatus, changed: true };
    }
    return { status: existing, changed: false };
  }

  if (existing === OrderStatus.CANCELLED) {
    return { status: OrderStatus.CANCELLED, changed: false };
  }

  if (
    existing === OrderStatus.NEW &&
    (incomingStatus === OrderStatus.PAID ||
      incomingStatus === OrderStatus.PACKED ||
      incomingStatus === OrderStatus.DISPATCHED ||
      incomingStatus === OrderStatus.DELIVERED ||
      incomingStatus === OrderStatus.CANCELLED)
  ) {
    return { status: incomingStatus, changed: true };
  }

  if (
    existing === OrderStatus.PAID &&
    (incomingStatus === OrderStatus.PACKED ||
      incomingStatus === OrderStatus.DISPATCHED ||
      incomingStatus === OrderStatus.DELIVERED ||
      incomingStatus === OrderStatus.CANCELLED)
  ) {
    return { status: incomingStatus, changed: true };
  }

  return { status: existing, changed: false };
}

export function resolveOrderSyncSince(options: {
  readonly explicitSinceIso?: string;
  readonly lastSyncAt?: Date | null;
  readonly initialLookbackDays?: number;
  readonly now?: Date;
}): Date {
  if (options.explicitSinceIso) {
    const parsed = new Date(options.explicitSinceIso);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  const nowMs = (options.now ?? new Date()).getTime();
  if (options.lastSyncAt && !Number.isNaN(options.lastSyncAt.getTime())) {
    return new Date(options.lastSyncAt.getTime() - OVERLAP_BUFFER_MS);
  }

  const lookbackDays = options.initialLookbackDays ?? 30;
  return new Date(nowMs - lookbackDays * MS_PER_DAY);
}

export function mergeOrderMetadataWithConflict(
  existingMetadata: OrderMetadata | null | undefined,
  incomingMetadata: OrderMetadata | null | undefined,
  conflict?: MarketplaceConflictWarning,
): OrderMetadata {
  const base: OrderMetadata = existingMetadata ? { ...existingMetadata } : {};
  const incoming: OrderMetadata = incomingMetadata ?? {};
  const merged: OrderMetadata = {
    ...base,
    ...incoming,
  };

  if (!conflict) {
    return merged;
  }

  const existingConflict = base.marketplaceConflict;
  if (
    existingConflict &&
    existingConflict.type === conflict.type &&
    existingConflict.existingStatus === conflict.existingStatus &&
    existingConflict.incomingStatus === conflict.incomingStatus
  ) {
    return {
      ...merged,
      marketplaceConflict: existingConflict,
    };
  }

  return {
    ...merged,
    marketplaceConflict: conflict,
  };
}

export function sanitizeOrderSyncErrorMessage(raw: string): string {
  return sanitizeErrorMessage(raw, "Order synchronization failed.", 500);
}

export function tryActivityHeartbeat(details?: unknown): void {
  try {
    Context.current().heartbeat(details);
  } catch {
    // Heartbeat throws when activities are invoked directly in unit tests.
  }
}
