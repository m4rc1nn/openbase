import { MAX_VARIANT_PARAMETERS } from "@openbase/contracts";
import { describe, expect, it } from "vitest";
import {
  createEmptyParameterRow,
  parseVariantParameters,
  slugifyParameterKey,
  validateParameterEditorRows,
} from "@/features/products/variant-parameters";

describe("variant-parameters helpers (KEY -> NAME -> VALUE)", () => {
  it("normalizes display names into valid lowercase parameter keys", () => {
    expect(slugifyParameterKey("  Kolor Główny! ")).toBe("kolor_glowny");
    expect(slugifyParameterKey("Size / EU")).toBe("size_eu");
    expect(slugifyParameterKey("---Weight (g)---")).toBe("weight_g");
    expect(slugifyParameterKey("a".repeat(80))).toHaveLength(64);
  });

  it("parses canonical KEY -> { name, value } JSONB and legacy scalar attributes", () => {
    const parsed = parseVariantParameters({
      color: { name: "Color", value: "Black" },
      Material: "Cotton",
    });

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      key: "color",
      name: "Color",
      value: "Black",
      keyTouched: true,
    });
    expect(parsed[1]).toMatchObject({
      key: "material",
      name: "Material",
      value: "Cotton",
      keyTouched: true,
    });
    expect(parseVariantParameters(undefined)).toEqual([]);
  });

  it("validates empty rows cleanly and compiles normalized canonical attributes", () => {
    expect(validateParameterEditorRows([])).toEqual({
      valid: true,
      tooMany: false,
      rowErrors: {},
      attributes: {},
    });

    const row1 = createEmptyParameterRow({
      key: " COLOR ",
      name: " Color ",
      value: " Black ",
    });
    const row2 = createEmptyParameterRow({
      key: "size",
      name: "Size",
      value: "M",
    });

    const result = validateParameterEditorRows([row1, row2]);
    expect(result.valid).toBe(true);
    expect(result.tooMany).toBe(false);
    expect(result.rowErrors).toEqual({});
    expect(result.attributes).toEqual({
      color: { name: "Color", value: "Black" },
      size: { name: "Size", value: "M" },
    });
  });

  it("rejects duplicate normalized keys, invalid key patterns, missing fields, and > max count", () => {
    const dupA = createEmptyParameterRow({
      key: "color",
      name: "Color",
      value: "Black",
    });
    const dupB = createEmptyParameterRow({
      key: " COLOR ",
      name: "Primary Color",
      value: "Red",
    });
    const badKey = createEmptyParameterRow({
      key: "bad key!",
      name: "Bad",
      value: "1",
    });
    const missingFields = createEmptyParameterRow({
      key: "",
      name: "",
      value: "",
    });

    const result = validateParameterEditorRows([
      dupA,
      dupB,
      badKey,
      missingFields,
    ]);

    expect(result.valid).toBe(false);
    expect(result.rowErrors[dupA.id]?.key).toBe("keyDuplicate");
    expect(result.rowErrors[dupB.id]?.key).toBe("keyDuplicate");
    expect(result.rowErrors[badKey.id]?.key).toBe("keyInvalid");
    expect(result.rowErrors[missingFields.id]).toEqual({
      key: "keyRequired",
      name: "nameRequired",
      value: "valueRequired",
    });

    const tooManyRows = Array.from(
      { length: MAX_VARIANT_PARAMETERS + 1 },
      (_, idx) =>
        createEmptyParameterRow({
          key: `param_${idx}`,
          name: `Param ${idx}`,
          value: `${idx}`,
        }),
    );
    const maxResult = validateParameterEditorRows(tooManyRows);
    expect(maxResult.valid).toBe(false);
    expect(maxResult.tooMany).toBe(true);
  });
});
