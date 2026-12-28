import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  marketplaceOffers,
  products,
  productVariants,
  type DbClient,
} from "@openbase/database";
import {
  extractOrderItemImageUrl,
  extractOrderItemOfferId,
  type OrderItemMetadata,
  type OrderPrimaryItemPreview,
} from "@openbase/contracts";

export interface OrderItemPreviewSummary {
  readonly itemsCount: number;
  readonly totalUnits: number;
  readonly primaryItem: OrderPrimaryItemPreview | null;
  readonly itemsPreview?: readonly OrderPrimaryItemPreview[];
}

export interface OrderItemImageInput {
  readonly integrationId: string | null;
  readonly sku: string;
  readonly imageUrl: string | null;
  readonly metadata: OrderItemMetadata;
}

export function nonEmptyTrimmed(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function resolveMissingOrderItemImages(
  db: DbClient,
  accountId: string,
  items: readonly OrderItemImageInput[],
): Promise<(item: OrderItemImageInput) => string | null> {
  const missingItems = items.filter(
    (item) => nonEmptyTrimmed(item.imageUrl) === null,
  );
  if (missingItems.length === 0) {
    return (item) => nonEmptyTrimmed(item.imageUrl);
  }

  const offerIds = new Set<string>();
  const integrationIds = new Set<string>();
  const skus = new Set<string>();

  for (const item of missingItems) {
    if (extractOrderItemImageUrl(item.metadata) !== null) {
      continue;
    }
    const offerId = extractOrderItemOfferId(item.metadata);
    if (offerId !== null) {
      offerIds.add(offerId);
      const integrationId = nonEmptyTrimmed(item.integrationId);
      if (integrationId !== null) {
        integrationIds.add(integrationId);
      }
    }
    const sku = nonEmptyTrimmed(item.sku);
    if (sku !== null) {
      skus.add(sku);
    }
  }

  const [offerRows, variantRows] = await Promise.all([
    offerIds.size > 0
      ? db
          .select({
            integrationId: marketplaceOffers.integrationId,
            externalOfferId: marketplaceOffers.externalOfferId,
            imageUrl: marketplaceOffers.imageUrl,
          })
          .from(marketplaceOffers)
          .where(
            and(
              eq(marketplaceOffers.accountId, accountId),
              ...(integrationIds.size > 0
                ? [
                    inArray(marketplaceOffers.integrationId, [
                      ...integrationIds,
                    ]),
                  ]
                : []),
              inArray(marketplaceOffers.externalOfferId, [...offerIds]),
            ),
          )
      : Promise.resolve([]),
    skus.size > 0
      ? db
          .select({
            sku: productVariants.sku,
            variantImageUrl: productVariants.imageUrl,
            productImageUrl: products.imageUrl,
          })
          .from(productVariants)
          .innerJoin(
            products,
            and(
              eq(products.id, productVariants.productId),
              eq(products.accountId, productVariants.accountId),
              isNull(products.deletedAt),
            ),
          )
          .where(
            and(
              eq(productVariants.accountId, accountId),
              isNull(productVariants.deletedAt),
              inArray(productVariants.sku, [...skus]),
            ),
          )
      : Promise.resolve([]),
  ]);

  const offerImageByScopedKey = new Map<string, string>();
  const offerImageByExternalId = new Map<string, string>();
  for (const row of offerRows) {
    const img = nonEmptyTrimmed(row.imageUrl);
    if (img === null) {
      continue;
    }
    offerImageByScopedKey.set(
      `${row.integrationId}:${row.externalOfferId}`,
      img,
    );
    if (!offerImageByExternalId.has(row.externalOfferId)) {
      offerImageByExternalId.set(row.externalOfferId, img);
    }
  }

  const variantImageBySku = new Map<string, string>();
  for (const row of variantRows) {
    const img =
      nonEmptyTrimmed(row.variantImageUrl) ??
      nonEmptyTrimmed(row.productImageUrl);
    if (img !== null && !variantImageBySku.has(row.sku)) {
      variantImageBySku.set(row.sku, img);
    }
  }

  return (item: OrderItemImageInput): string | null => {
    const direct = nonEmptyTrimmed(item.imageUrl);
    if (direct !== null) {
      return direct;
    }
    const metaImg = extractOrderItemImageUrl(item.metadata);
    if (metaImg !== null) {
      return metaImg;
    }
    const offerId = extractOrderItemOfferId(item.metadata);
    if (offerId !== null) {
      if (item.integrationId !== null) {
        const scoped = offerImageByScopedKey.get(
          `${item.integrationId}:${offerId}`,
        );
        if (scoped !== undefined) {
          return scoped;
        }
      }
      const unscoped = offerImageByExternalId.get(offerId);
      if (unscoped !== undefined) {
        return unscoped;
      }
    }
    const sku = nonEmptyTrimmed(item.sku);
    if (sku !== null) {
      const variantImg = variantImageBySku.get(sku);
      if (variantImg !== undefined) {
        return variantImg;
      }
    }
    return null;
  };
}
