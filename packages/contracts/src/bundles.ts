import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import "./formats";

export const PRODUCT_VARIANT_KINDS = ["STANDARD", "BUNDLE"] as const;
export enum ProductVariantKind {
  STANDARD = "STANDARD",
  BUNDLE = "BUNDLE",
}
export const ProductVariantKindSchema = Type.Enum(ProductVariantKind);

export const BundleComponentInputSchema = Type.Object(
  {
    componentVariantId: Type.String({ format: "uuid" }),
    quantity: Type.Integer({ minimum: 1, maximum: 10_000 }),
  },
  { additionalProperties: false },
);
export type BundleComponentInput = Static<typeof BundleComponentInputSchema>;

export const BundleComponentSummarySchema = Type.Object(
  {
    componentVariantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    ean: Type.Union([Type.String(), Type.Null()]),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    quantity: Type.Integer({ minimum: 1 }),
    sellableStock: Type.Integer(),
    availableSets: Type.Integer({ minimum: 0 }),
    weightGrams: Type.Union([Type.Integer(), Type.Null()]),
    purchasePriceGross: Type.Union([Type.String(), Type.Null()]),
    currency: Type.String({ minLength: 3, maxLength: 3 }),
    isBottleneck: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type BundleComponentSummary = Static<
  typeof BundleComponentSummarySchema
>;

export const BundleStockBottleneckSchema = Type.Object(
  {
    componentVariantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    productName: Type.String(),
    variantName: Type.String(),
    sku: Type.String(),
    requiredQuantity: Type.Integer({ minimum: 1 }),
    sellableStock: Type.Integer(),
    availableSets: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type BundleStockBottleneck = Static<typeof BundleStockBottleneckSchema>;

export const SetBundleComponentsRequestSchema = Type.Object(
  {
    components: Type.Array(BundleComponentInputSchema, {
      minItems: 1,
      maxItems: 50,
    }),
  },
  { additionalProperties: false },
);
export type SetBundleComponentsRequest = Static<
  typeof SetBundleComponentsRequestSchema
>;

export const CreateSetFromOfferRequestSchema = Type.Object(
  {
    offerId: Type.String({ format: "uuid" }),
    name: Type.String({ minLength: 1, maxLength: 255 }),
    sku: Type.String({ minLength: 1, maxLength: 128 }),
    ean: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
    priceGross: Type.Optional(Type.Number({ minimum: 0 })),
    currency: Type.Optional(Type.String({ minLength: 3, maxLength: 3 })),
    imageUrl: Type.Optional(
      Type.Union([Type.String({ maxLength: 2048 }), Type.Null()]),
    ),
    syncStockEnabled: Type.Optional(Type.Boolean({ default: true })),
    components: Type.Array(BundleComponentInputSchema, {
      minItems: 1,
      maxItems: 50,
    }),
  },
  { additionalProperties: false },
);
export type CreateSetFromOfferRequest = Static<
  typeof CreateSetFromOfferRequestSchema
>;

export const OrderItemBundleComponentSnapshotSchema = Type.Object(
  {
    variantId: Type.String({ format: "uuid" }),
    productId: Type.String({ format: "uuid" }),
    sku: Type.String(),
    ean: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    name: Type.String(),
    productName: Type.Optional(Type.String()),
    imageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    quantityPerSet: Type.Integer({ minimum: 1 }),
    totalQuantity: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);
export type OrderItemBundleComponentSnapshot = Static<
  typeof OrderItemBundleComponentSnapshotSchema
>;

export const OrderItemBundleSnapshotSchema = Type.Object(
  {
    bundleVariantId: Type.String({ format: "uuid" }),
    bundleSku: Type.String(),
    bundleName: Type.String(),
    components: Type.Array(OrderItemBundleComponentSnapshotSchema, {
      minItems: 1,
    }),
  },
  { additionalProperties: false },
);
export type OrderItemBundleSnapshot = Static<
  typeof OrderItemBundleSnapshotSchema
>;

export function parseOrderItemBundleSnapshot(
  metadata: unknown,
): OrderItemBundleSnapshot | null {
  if (
    !metadata ||
    typeof metadata !== "object" ||
    Array.isArray(metadata) ||
    !("bundleSnapshot" in metadata)
  ) {
    return null;
  }
  const raw = metadata.bundleSnapshot;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  if (!Value.Check(OrderItemBundleSnapshotSchema, raw)) {
    return null;
  }
  return raw;
}

export interface BundleStockComponentInput {
  readonly componentVariantId: string;
  readonly quantity: number;
  readonly sellableStock: number;
}

export interface BundleStockCalculation<
  T extends BundleStockComponentInput = BundleStockComponentInput,
> {
  readonly sellable: number;
  readonly bottleneck: T | null;
}

export function computeBundleSellableStock<T extends BundleStockComponentInput>(
  components: readonly T[],
): BundleStockCalculation<T> {
  if (components.length === 0) {
    return { sellable: 0, bottleneck: null };
  }

  let minSets = Number.POSITIVE_INFINITY;
  let bottleneck: T | null = null;

  for (const component of components) {
    if (component.quantity <= 0) {
      return { sellable: 0, bottleneck: component };
    }
    const safeStock = Math.max(0, Math.floor(component.sellableStock));
    const availableSets = Math.floor(safeStock / component.quantity);
    if (availableSets < minSets) {
      minSets = availableSets;
      bottleneck = component;
    }
  }

  return {
    sellable: Number.isFinite(minSets) ? minSets : 0,
    bottleneck,
  };
}
