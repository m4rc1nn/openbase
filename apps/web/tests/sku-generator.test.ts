import { describe, expect, it } from "vitest";
import {
  generateSetSkuFromName,
  generateVariantSku,
  slugifySkuSegment,
} from "@/lib/sku-generator";

describe("sku-generator", () => {
  it("transliterates Polish diacritics and normalizes separators", () => {
    expect(slugifySkuSegment("Żelki kwaśne 100g!")).toBe("ZELKI-KWASNE-100G");
    expect(slugifySkuSegment("Łódź, Śliwka & Ósemka")).toBe(
      "LODZ-SLIWKA-OSEMKA",
    );
    expect(slugifySkuSegment("   ---   ")).toBe("");
  });

  it("preserves SET- prefix behavior and strips duplicate SET/ZESTAW prefix", () => {
    expect(generateSetSkuFromName("Zestaw Świąteczny")).toBe("SET-SWIATECZNY");
    expect(generateSetSkuFromName("SET Breakfast Box")).toBe(
      "SET-BREAKFAST-BOX",
    );
    expect(generateSetSkuFromName("   ")).toBe("");
  });

  it("generates variant SKUs from product and variant names without duplicating identical values", () => {
    expect(generateVariantSku("Koszulka Bawełniana", "Czarna L")).toBe(
      "KOSZULKA-BAWELNIANA-CZARNA-L",
    );
    expect(generateVariantSku("Krem Czekoladowy", "")).toBe("KREM-CZEKOLADOWY");
    expect(generateVariantSku("Krem Czekoladowy", "Krem Czekoladowy")).toBe(
      "KREM-CZEKOLADOWY",
    );
    expect(generateVariantSku("", "Czarna M")).toBe("CZARNA-M");
    expect(generateVariantSku("", "")).toBe("");
  });

  it("deduplicates colliding SKUs case-insensitively with numeric suffixes", () => {
    expect(generateVariantSku("Koszulka", "Czarna", ["KOSZULKA-CZARNA"])).toBe(
      "KOSZULKA-CZARNA-2",
    );
    expect(
      generateVariantSku("Koszulka", "Czarna", [
        "koszulka-czarna",
        "KOSZULKA-CZARNA-2",
      ]),
    ).toBe("KOSZULKA-CZARNA-3");
  });
});
