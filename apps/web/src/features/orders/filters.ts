import { OrderStatus, PaymentStatus } from "@openbase/contracts";

export interface OrdersUrlFilters {
  readonly status?: OrderStatus;
  readonly paymentStatus?: PaymentStatus;
  readonly integrationId?: string;
  readonly search?: string;
  readonly createdFrom?: string;
  readonly createdTo?: string;
}

export interface OrdersUrlState {
  readonly filters: OrdersUrlFilters;
  readonly orderId: string | null;
}

export interface OrdersUrlPatch {
  readonly status?: OrderStatus | null;
  readonly paymentStatus?: PaymentStatus | null;
  readonly integrationId?: string | null;
  readonly search?: string | null;
  readonly createdFrom?: string | null;
  readonly createdTo?: string | null;
  readonly orderId?: string | null;
}

const ORDER_STATUS_LOOKUP: Readonly<Record<string, OrderStatus>> = {
  [OrderStatus.NEW]: OrderStatus.NEW,
  [OrderStatus.PAID]: OrderStatus.PAID,
  [OrderStatus.PACKED]: OrderStatus.PACKED,
  [OrderStatus.DISPATCHED]: OrderStatus.DISPATCHED,
  [OrderStatus.CANCELLED]: OrderStatus.CANCELLED,
  [OrderStatus.RETURNED]: OrderStatus.RETURNED,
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

  return {
    filters: {
      ...(status ? { status } : {}),
      ...(paymentStatus ? { paymentStatus } : {}),
      ...(integrationId ? { integrationId } : {}),
      ...(search ? { search } : {}),
      ...(createdFrom ? { createdFrom } : {}),
      ...(createdTo ? { createdTo } : {}),
    },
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
  applyField("paymentStatus", patch.paymentStatus);
  applyField("integrationId", patch.integrationId);
  applyField("search", patch.search);
  applyField("createdFrom", patch.createdFrom);
  applyField("createdTo", patch.createdTo);
  applyField("orderId", patch.orderId);

  const query = next.toString();
  return query.length > 0 ? `${pathname}?${query}` : pathname;
}

export function countActiveOrderFilters(filters: OrdersUrlFilters): number {
  let count = 0;
  if (filters.status) count += 1;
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
    paymentStatus: filters.paymentStatus ?? null,
    integrationId: filters.integrationId ?? null,
    search: filters.search ?? null,
    createdFrom: filters.createdFrom ?? null,
    createdTo: filters.createdTo ?? null,
  });
}
