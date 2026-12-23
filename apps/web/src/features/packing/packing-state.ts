import {
  extractOrderOperationalSignals,
  IntegrationStatus,
  parseOrderItemBundleSnapshot,
  parseOrderMarketplaceConflict,
  resolveCodAmountDue,
  IntegrationType,
  OrderStatus,
  type DispatchShipmentPackage,
  type IntegrationSummary,
  type OrderLineItemResponse,
  type OrderSummary,
  type ShipmentPackageType,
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
  integrations: readonly IntegrationSummary[],
): readonly IntegrationSummary[] {
  return integrations.filter(
    (integration) =>
      integration.type === IntegrationType.COURIER &&
      integration.status === IntegrationStatus.ACTIVE,
  );
}

export function getOrderEffectiveCreatedAt(
  order: Pick<OrderSummary, "createdAt" | "externalCreatedAt">,
): string {
  return order.externalCreatedAt ?? order.createdAt;
}

export function compareOrdersNewestFirst(
  a: Pick<OrderSummary, "id" | "createdAt" | "externalCreatedAt">,
  b: Pick<OrderSummary, "id" | "createdAt" | "externalCreatedAt">,
): number {
  const dateDiff =
    new Date(getOrderEffectiveCreatedAt(b)).getTime() -
    new Date(getOrderEffectiveCreatedAt(a)).getTime();
  if (dateDiff !== 0) {
    return dateDiff;
  }
  const aId = a.id.toLowerCase();
  const bId = b.id.toLowerCase();
  if (bId > aId) {
    return 1;
  }
  if (bId < aId) {
    return -1;
  }
  return 0;
}

function getDeadlineEpochMs(
  order: Pick<OrderSummary, "dispatchDeadline" | "metadata" | "invoiceAddress">,
): number {
  const deadline =
    order.dispatchDeadline ??
    extractOrderOperationalSignals(order).dispatchDeadline;
  if (!deadline) {
    return Number.POSITIVE_INFINITY;
  }
  const parsed = Date.parse(deadline);
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
}

/**
 * Sorts the packing queue by closest Allegro dispatch deadline first, then FIFO
 * (oldest effective creation timestamp first) for orders without a deadline or
 * with identical priority.
 */
export function compareOrdersForPackingQueue(
  a: Pick<
    OrderSummary,
    | "id"
    | "createdAt"
    | "externalCreatedAt"
    | "dispatchDeadline"
    | "metadata"
    | "invoiceAddress"
  >,
  b: Pick<
    OrderSummary,
    | "id"
    | "createdAt"
    | "externalCreatedAt"
    | "dispatchDeadline"
    | "metadata"
    | "invoiceAddress"
  >,
): number {
  const aDeadline = getDeadlineEpochMs(a);
  const bDeadline = getDeadlineEpochMs(b);

  if (aDeadline !== bDeadline) {
    return aDeadline - bDeadline;
  }

  const fifoDiff =
    new Date(getOrderEffectiveCreatedAt(a)).getTime() -
    new Date(getOrderEffectiveCreatedAt(b)).getTime();
  if (fifoDiff !== 0) {
    return fifoDiff;
  }

  const aId = a.id.toLowerCase();
  const bId = b.id.toLowerCase();
  if (aId < bId) {
    return -1;
  }
  if (aId > bId) {
    return 1;
  }
  return 0;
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

  return combined.sort(compareOrdersForPackingQueue);
}

export function buildPackagePayloadFromInputs(fields: {
  readonly weight: string;
  readonly width: string;
  readonly height: string;
  readonly length: string;
}): DispatchShipmentPackage {
  const normalizeDecimal = (raw: string): string =>
    raw.trim().replace(",", ".");
  const parseNumeric = (raw: string): number => Number(normalizeDecimal(raw));
  const parseOptional = (raw: string): number | undefined => {
    const trimmed = normalizeDecimal(raw);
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

export function buildPackagePayloadFromCmInputs(fields: {
  readonly weight: string;
  readonly widthCm: string;
  readonly heightCm: string;
  readonly lengthCm: string;
}): DispatchShipmentPackage {
  const normalizeDecimal = (raw: string): string =>
    raw.trim().replace(",", ".");
  const parseNumeric = (raw: string): number => Number(normalizeDecimal(raw));
  const parseOptionalMm = (raw: string): number | undefined => {
    const trimmed = normalizeDecimal(raw);
    if (trimmed.length === 0) {
      return undefined;
    }
    const cm = Number(trimmed);
    return Number.isFinite(cm) ? Math.round(cm * 10) : Number.NaN;
  };

  const width = parseOptionalMm(fields.widthCm);
  const height = parseOptionalMm(fields.heightCm);
  const length = parseOptionalMm(fields.lengthCm);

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

export const MAX_DISPATCH_PACKAGES = 10;

export interface DispatchPackageDraft {
  readonly id: string;
  readonly type: ShipmentPackageType;
  readonly weight: string;
  readonly width: string;
  readonly height: string;
  readonly length: string;
  readonly textOnLabel: string;
}

export function createDefaultPackageDraft(id = "pkg-0"): DispatchPackageDraft {
  return {
    id,
    type: "PACKAGE",
    weight: "1.0",
    width: "",
    height: "",
    length: "",
    textOnLabel: "",
  };
}

export function buildMultiPackagePayloads(
  drafts: readonly DispatchPackageDraft[],
): readonly DispatchShipmentPackage[] {
  return drafts.slice(0, MAX_DISPATCH_PACKAGES).map((draft) => {
    const base = buildPackagePayloadFromCmInputs({
      weight: draft.weight,
      widthCm: draft.width,
      heightCm: draft.height,
      lengthCm: draft.length,
    });
    const text = draft.textOnLabel.trim();
    return {
      ...base,
      type: draft.type,
      ...(text.length > 0 ? { textOnLabel: text } : {}),
    };
  });
}

export function requiresReview(order: OrderSummary) {
  return (
    Boolean(parseOrderMarketplaceConflict(order.metadata)) ||
    resolveCodAmountDue(order).status === "BLOCKED"
  );
}

export function matchesOrderNumber(order: OrderSummary, query: string) {
  return (
    order.externalOrderId.toLowerCase() === query.toLowerCase() ||
    (!!order.orderNumber &&
      String(order.orderNumber) === query.replace(/^#/, "")) ||
    order.shipment?.trackingNumber === query
  );
}

export function buildPickGroups(items: readonly OrderLineItemResponse[]) {
  return items.map((item) => {
    const bundle =
      item.bundleSnapshot ?? parseOrderItemBundleSnapshot(item.metadata);
    const lines = bundle
      ? bundle.components.map((component) => ({
          id: component.variantId,
          sku: component.sku,
          name:
            component.productName && component.productName !== component.name
              ? `${component.productName} · ${component.name}`
              : component.name,
          ean: component.ean,
          imageUrl: component.imageUrl,
          quantity: item.quantity * component.quantityPerSet,
        }))
      : [item];
    return {
      item,
      bundle,
      lines: lines.map((line) => ({
        ...line,
        key: JSON.stringify([
          item.id,
          line.id,
          line.sku,
          line.ean,
          line.quantity,
        ]),
      })),
    };
  });
}
