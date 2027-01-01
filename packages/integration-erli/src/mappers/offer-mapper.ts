import type { MarketplaceOffer } from "@openbase/integrations-core";
import type { ErliProduct } from "../schemas/index";
import { minorUnitsToDecimalString } from "./money";

function normalizeOptionalString(value?: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function mapErliVatRate(taxRate?: string | null): string | null {
  switch (taxRate?.trim().toUpperCase()) {
    case "TAX_0":
      return "0";
    case "TAX_5":
      return "5";
    case "TAX_7":
      return "7";
    case "TAX_8":
      return "8";
    case "TAX_19":
      return "19";
    case "TAX_23":
      return "23";
    case "TAX_ZW":
      return "ZW";
    case "TAX_NP":
      return "NP";
    default:
      return null;
  }
}

export function mapErliProductToMarketplaceOffer(
  product: ErliProduct,
): MarketplaceOffer {
  const externalOfferId = String(product.externalId);
  const firstImage = product.images[0];
  const imageUrl =
    normalizeOptionalString(firstImage?.internalUrl) ??
    normalizeOptionalString(firstImage?.url);

  const publicationStatus =
    product.archived === true
      ? "ARCHIVED"
      : product.status === "active"
        ? "ACTIVE"
        : "INACTIVE";

  return {
    externalOfferId,
    externalSku: normalizeOptionalString(product.sku),
    name: product.name,
    ean: normalizeOptionalString(product.ean),
    priceGross: minorUnitsToDecimalString(product.price),
    currency: product.currency.trim().toUpperCase(),
    vatRate: mapErliVatRate(product.taxRate),
    stock: Math.max(0, product.stock),
    publicationStatus,
    imageUrl,
    metadata: {
      marketplaceId: product.marketplaceId,
      slug: product.slug,
      ...(product.baseMarket ? { baseMarket: product.baseMarket } : {}),
    },
  };
}
