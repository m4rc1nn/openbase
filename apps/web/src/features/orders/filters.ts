import {
  OrderStatus,
  OrderStatusGroup,
  PaymentStatus,
} from "@openbase/contracts";
import {
  DEFAULT_TABLE_PAGE_SIZE,
  parsePageSizeParam,
  serializePageSizeParam,
  type TablePageSizeSetting,
} from "@/components/data-table";

export interface OrdersUrlFilters {
  readonly status?: OrderStatus;
  readonly statusGroup?: OrderStatusGroup;
  readonly paymentStatus?: PaymentStatus;
  readonly integrationId?: string;
  readonly search?: string;
  readonly createdFrom?: string;
  readonly createdTo?: string;
}

export interface OrdersUrlState {
  readonly filters: OrdersUrlFilters;
  readonly pageSize: TablePageSizeSetting;
  readonly orderId: string | null;
}

export interface OrdersUrlPatch {
  readonly status?: OrderStatus | null;
  readonly statusGroup?: OrderStatusGroup | null;
  readonly paymentStatus?: PaymentStatus | null;
  readonly integrationId?: string | null;
  readonly search?: string | null;
  readonly createdFrom?: string | null;
  readonly createdTo?: string | null;
  readonly pageSize?: TablePageSizeSetting | null;
  readonly orderId?: string | null;
}

const ORDER_STATUS_LOOKUP: Readonly<Record<string, OrderStatus>> = {
  [OrderStatus.NEW]: OrderStatus.NEW,
  [OrderStatus.PAID]: OrderStatus.PAID,
  [OrderStatus.PACKED]: OrderStatus.PACKED,
  [OrderStatus.DISPATCHED]: OrderStatus.DISPATCHED,
  [OrderStatus.DELIVERED]: OrderStatus.DELIVERED,
  [OrderStatus.CANCELLED]: OrderStatus.CANCELLED,
  [OrderStatus.RETURNED]: OrderStatus.RETURNED,
};

const ORDER_STATUS_GROUP_LOOKUP: Readonly<Record<string, OrderStatusGroup>> = {
  [OrderStatusGroup.TO_SHIP]: OrderStatusGroup.TO_SHIP,
  [OrderStatusGroup.UNPAID]: OrderStatusGroup.UNPAID,
  [OrderStatusGroup.DISPATCHED]: OrderStatusGroup.DISPATCHED,
  [OrderStatusGroup.DELIVERED]: OrderStatusGroup.DELIVERED,
  [OrderStatusGroup.CANCELLED_RETURNED]: OrderStatusGroup.CANCELLED_RETURNED,
};

const PAYMENT_STATUS_LOOKUP: Readonly<Record<string, PaymentStatus>> = {
  [PaymentStatus.UNPAID]: PaymentStatus.UNPAID,
  [PaymentStatus.PAID]: PaymentStatus.PAID,
  [PaymentStatus.CASH_ON_DELIVERY]: PaymentStatus.CASH_ON_DELIVERY,
  [PaymentStatus.REFUNDED]: PaymentStatus.REFUNDED,
  [PaymentStatus.PARTIALLY_REFUNDED]: PaymentStatus.PARTIALLY_REFUNDED,
};

export interface SearchParamsLike {
  get(name: string): string | null;
  toString(): string;
}

export function parseOrderStatusParam(
  value: string | null,
): OrderStatus | undefined {
  if (!value) {
    return undefined;
  }
  return ORDER_STATUS_LOOKUP[value];
}

export function parseOrderStatusGroupParam(
  value: string | null,
): OrderStatusGroup | undefined {
  if (!value) {
    return undefined;
  }
  return ORDER_STATUS_GROUP_LOOKUP[value];
}

export function parsePaymentStatusParam(
  value: string | null,
): PaymentStatus | undefined {
  if (!value) {
    return undefined;
  }
  return PAYMENT_STATUS_LOOKUP[value];
}

export function parseOrdersSearchParams(
  params: SearchParamsLike,
): OrdersUrlState {
  const status = parseOrderStatusParam(params.get("status"));
  const statusGroup = status
    ? undefined
    : parseOrderStatusGroupParam(params.get("statusGroup"));
  const paymentStatus = parsePaymentStatusParam(params.get("paymentStatus"));
  const rawIntegrationId = params.get("integrationId")?.trim();
  const integrationId =
    rawIntegrationId && rawIntegrationId.length > 0
      ? rawIntegrationId
      : undefined;
  const rawSearch = params.get("search")?.trim();
  const search = rawSearch && rawSearch.length > 0 ? rawSearch : undefined;
  const rawCreatedFrom = params.get("createdFrom")?.trim();
  const createdFrom =
    rawCreatedFrom && rawCreatedFrom.length > 0 ? rawCreatedFrom : undefined;
  const rawCreatedTo = params.get("createdTo")?.trim();
  const createdTo =
    rawCreatedTo && rawCreatedTo.length > 0 ? rawCreatedTo : undefined;
  const rawOrderId = params.get("orderId")?.trim();
  const orderId = rawOrderId && rawOrderId.length > 0 ? rawOrderId : null;
  const pageSize = parsePageSizeParam(params.get("limit"));

  return {
    filters: {
      ...(status ? { status } : {}),
      ...(statusGroup ? { statusGroup } : {}),
      ...(paymentStatus ? { paymentStatus } : {}),
      ...(integrationId ? { integrationId } : {}),
      ...(search ? { search } : {}),
      ...(createdFrom ? { createdFrom } : {}),
      ...(createdTo ? { createdTo } : {}),
    },
    pageSize,
    orderId,
  };
}

export function buildOrdersUrl(
  pathname: string,
  currentParams: SearchParamsLike,
  patch: OrdersUrlPatch,
): string {
  const next = new URLSearchParams(currentParams.toString());

  const applyField = (key: string, value: string | null | undefined) => {
    if (value === undefined) {
      return;
    }
    if (value === null || value.trim().length === 0) {
      next.delete(key);
    } else {
      next.set(key, value.trim());
    }
  };

  applyField("status", patch.status);
  applyField("statusGroup", patch.statusGroup);
  applyField("paymentStatus", patch.paymentStatus);
  applyField("integrationId", patch.integrationId);
  applyField("search", patch.search);
  applyField("createdFrom", patch.createdFrom);
  applyField("createdTo", patch.createdTo);
  applyField("orderId", patch.orderId);
  if (patch.pageSize !== undefined) {
    const serialized =
      patch.pageSize === null
        ? serializePageSizeParam(DEFAULT_TABLE_PAGE_SIZE)
        : serializePageSizeParam(patch.pageSize);
    applyField("limit", serialized);
  }

  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
}

export function buildOrderDetailHref(
  orderId: string,
  currentListParams?: SearchParamsLike,
): string {
  const base = `/orders/${encodeURIComponent(orderId)}`;
  const rawQuery = currentListParams?.toString() ?? "";
  if (rawQuery.length === 0) {
    return base;
  }
  const returnTo = `/orders?${rawQuery}`;
  return `${base}?returnTo=${encodeURIComponent(returnTo)}`;
}

export function resolveSafeOrdersReturnHref(
  returnTo: string | null | undefined,
): string {
  if (!returnTo) {
    return "/orders";
  }
  const trimmed = returnTo.trim();
  if (
    trimmed === "/orders" ||
    (trimmed.startsWith("/orders?") && !trimmed.startsWith("//"))
  ) {
    return trimmed;
  }
  return "/orders";
}

export function formatLocalCalendarDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function toLocalDateBoundaryIso(
  value: string,
  boundary: "start" | "end",
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) {
    return value;
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const localDate =
    boundary === "start"
      ? new Date(year, month, day, 0, 0, 0, 0)
      : new Date(year, month, day, 23, 59, 59, 999);
  if (Number.isNaN(localDate.getTime())) {
    return value;
  }
  return localDate.toISOString();
}

export function countActiveOrderFilters(filters: OrdersUrlFilters): number {
  let count = 0;
  if (filters.status) count += 1;
  if (filters.statusGroup) count += 1;
  if (filters.paymentStatus) count += 1;
  if (filters.integrationId) count += 1;
  if (filters.search) count += 1;
  if (filters.createdFrom) count += 1;
  if (filters.createdTo) count += 1;
  return count;
}

export function hasActiveOrderFilters(filters: OrdersUrlFilters): boolean {
  return countActiveOrderFilters(filters) > 0;
}

export function serializeOrderFiltersKey(filters: OrdersUrlFilters): string {
  return JSON.stringify({
    status: filters.status ?? null,
    statusGroup: filters.statusGroup ?? null,
    paymentStatus: filters.paymentStatus ?? null,
    integrationId: filters.integrationId ?? null,
    search: filters.search ?? null,
    createdFrom: filters.createdFrom ?? null,
    createdTo: filters.createdTo ?? null,
  });
}
