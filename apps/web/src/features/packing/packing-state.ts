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

export type PackedQuantitiesMap = Readonly<Record<string, number>>;

export type QuantityValidationResult =
  | { readonly valid: true; readonly value: number }
  | {
      readonly valid: false;
      readonly reason: "invalid_integer" | "over_packed";
    };

export function validatePackedQuantity(
  candidate: number,
  requiredQuantity: number,
): QuantityValidationResult {
  if (!Number.isInteger(candidate) || candidate < 0) {
    return { valid: false, reason: "invalid_integer" };
  }
  if (candidate > requiredQuantity) {
    return { valid: false, reason: "over_packed" };
  }
  return { valid: true, value: candidate };
}

export function parseQuantityInputString(
  rawValue: string,
  requiredQuantity: number,
): QuantityValidationResult {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return { valid: true, value: 0 };
  }
  if (!/^-?\d+$/.test(trimmed)) {
    return { valid: false, reason: "invalid_integer" };
  }
  const numeric = Number.parseInt(trimmed, 10);
  return validatePackedQuantity(numeric, requiredQuantity);
}

export interface PackingProgressSummary {
  readonly packedUnits: number;
  readonly requiredUnits: number;
  readonly completedItems: number;
  readonly totalItems: number;
  readonly percent: number;
  readonly isComplete: boolean;
}

export function computePackingProgress(
  items: readonly OrderLineItemResponse[],
  packedByItemId: PackedQuantitiesMap,
): PackingProgressSummary {
  if (items.length === 0) {
    return {
      packedUnits: 0,
      requiredUnits: 0,
      completedItems: 0,
      totalItems: 0,
      percent: 0,
      isComplete: false,
    };
  }

  let packedUnits = 0;
  let requiredUnits = 0;
  let completedItems = 0;

  for (const item of items) {
    const rawPacked = packedByItemId[item.id] ?? 0;
    const clampedPacked = Math.max(0, Math.min(rawPacked, item.quantity));
    packedUnits += clampedPacked;
    requiredUnits += item.quantity;
    if (clampedPacked === item.quantity) {
      completedItems += 1;
    }
  }

  const percent =
    requiredUnits > 0 ? Math.round((packedUnits / requiredUnits) * 100) : 0;

  return {
    packedUnits,
    requiredUnits,
    completedItems,
    totalItems: items.length,
    percent,
    isComplete:
      requiredUnits > 0 &&
      packedUnits === requiredUnits &&
      completedItems === items.length,
  };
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
