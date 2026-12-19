import { describe, expect, it } from "vitest";
import { SkuMappingPolicy } from "@openbase/contracts";
import { resolveImportVariantSku } from "../../src/activities/offers/import-domain";

describe("Import Domain SKU Policy", () => {
  it("generates explicit internal SKU by default even when externalSku is present", () => {
    const resolved = resolveImportVariantSku({
      externalOfferId: "123456789",
      externalSku: "EXT-ABC-1",
      skuMappingPolicy: SkuMappingPolicy.GENERATE_INTERNAL,
    });
    expect(resolved).toEqual({
      sku: "ALLEGRO-OFFER-123456789",
      skuGenerated: true,
    });
  });

  it("uses externalSku only when USE_EXTERNAL_ID_AS_SKU policy is explicitly selected", () => {
    const resolved = resolveImportVariantSku({
      externalOfferId: "123456789",
      externalSku: "EXT-ABC-1",
      skuMappingPolicy: SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU,
    });
    expect(resolved).toEqual({
      sku: "EXT-ABC-1",
      skuGenerated: false,
    });
  });

  it("falls back to generated internal SKU when externalSku is null even under USE_EXTERNAL_ID_AS_SKU", () => {
    const resolved = resolveImportVariantSku({
      externalOfferId: "999",
      externalSku: null,
      skuMappingPolicy: SkuMappingPolicy.USE_EXTERNAL_ID_AS_SKU,
    });
    expect(resolved).toEqual({
      sku: "ALLEGRO-OFFER-999",
      skuGenerated: true,
    });
  });
});
