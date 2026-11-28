import {
  IntegrationStatus,
  IntegrationType,
  OrderStatus,
  type DispatchShipmentPackage,
  type Integration,
  type OrderLineItemResponse,
  type OrderSummary,
} from "@openbase/contracts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuidString(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

export function countTotalOrderUnits(
  items: readonly OrderLineItemResponse[],
): number {
  let total = 0;
  for (const item of items) {
    total += item.quantity;
  }
  return total;
}

export function filterActiveCourierIntegrations(
  integrations: readonly Integration[],
): readonly Integration[] {
  return integrations.filter(
    (integration) =>
      integration.type === IntegrationType.COURIER &&
      integration.status === IntegrationStatus.ACTIVE,
  );
}

export function mergePackableOrders(
  paidOrders: readonly OrderSummary[],
  packedOrders: readonly OrderSummary[],
): readonly OrderSummary[] {
  const seen = new Set<string>();
  const combined: OrderSummary[] = [];

  for (const order of [...paidOrders, ...packedOrders]) {
    if (
      (order.status === OrderStatus.PAID ||
        order.status === OrderStatus.PACKED) &&
      !seen.has(order.id)
    ) {
      seen.add(order.id);
      combined.push(order);
    }
  }

  return combined.sort((a, b) => {
    const dateDiff =
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    if (dateDiff !== 0) {
      return dateDiff;
    }
    return b.id.localeCompare(a.id);
  });
}

export function buildPackagePayloadFromInputs(fields: {
  readonly weight: string;
  readonly width: string;
  readonly height: string;
  readonly length: string;
}): DispatchShipmentPackage {
  const parseNumeric = (raw: string): number => Number(raw.trim());
  const parseOptional = (raw: string): number | undefined => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return undefined;
    }
    return Number(trimmed);
  };

  const width = parseOptional(fields.width);
  const height = parseOptional(fields.height);
  const length = parseOptional(fields.length);

  return {
    weight:
      fields.weight.trim().length > 0
        ? parseNumeric(fields.weight)
        : Number.NaN,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(length !== undefined ? { length } : {}),
  };
}
