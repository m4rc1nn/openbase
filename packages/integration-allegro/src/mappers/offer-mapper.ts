import type { MarketplaceOffer } from "@openbase/integrations-core";
import type { AllegroSaleOffer } from "../schemas/index";

/**
 * Maps an Allegro `/sale/offers` entry to a normalized `MarketplaceOffer`.
 * Keeps `externalSku` strictly separate from OpenBase internal SKU generation.
 */
export function mapAllegroOfferToMarketplaceOffer(
  offer: AllegroSaleOffer,
): MarketplaceOffer {
  const externalSkuRaw = offer.external?.id?.trim();
  const externalSku =
    externalSkuRaw && externalSkuRaw.length > 0 ? externalSkuRaw : null;

  const rawImageUrl = offer.primaryImage?.url?.trim();
  const imageUrl = rawImageUrl && rawImageUrl.length > 0 ? rawImageUrl : null;

  return {
    externalOfferId: offer.id,
    externalSku,
    name: offer.name,
    ean: null,
    priceGross: offer.sellingMode?.price?.amount ?? "0.00",
    currency: offer.sellingMode?.price?.currency ?? "PLN",
    vatRate: null,
    stock: offer.stock?.available ?? 0,
    publicationStatus: offer.publication?.status ?? "ACTIVE",
    imageUrl,
  };
}
