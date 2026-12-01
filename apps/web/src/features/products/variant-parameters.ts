import {
  MAX_VARIANT_PARAMETERS,
  VARIANT_PARAMETER_KEY_REGEX,
  type VariantAttributes,
  type VariantParameterRow,
} from "@openbase/contracts";

export interface VariantParameterEditorRow extends VariantParameterRow {
  readonly id: string;
  readonly keyTouched: boolean;
}

export type ParameterRowErrorKey =
  | "keyRequired"
  | "keyInvalid"
  | "keyDuplicate"
  | "nameRequired"
  | "valueRequired";

export interface ParameterRowValidationErrors {
  readonly key?: ParameterRowErrorKey;
  readonly name?: ParameterRowErrorKey;
  readonly value?: ParameterRowErrorKey;
}

export interface ParameterRowsValidationResult {
  readonly valid: boolean;
  readonly tooMany: boolean;
  readonly rowErrors: Readonly<Record<string, ParameterRowValidationErrors>>;
  readonly attributes: VariantAttributes;
}

export function slugifyParameterKey(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "");
  return slug.slice(0, 64);
}

export function createEmptyParameterRow(
  seed?: Partial<Pick<VariantParameterRow, "key" | "name" | "value">>,
): VariantParameterEditorRow {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `param-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    key: seed?.key ?? "",
    name: seed?.name ?? "",
    value: seed?.value ?? "",
    keyTouched: Boolean(seed?.key),
  };
}

/**
 * Parses `product_variants.attributes` JSONB into editor rows.
 * Supports canonical `{ [key]: { name, value } }` entries as well as legacy
 * scalar `{ [key]: "value" }` entries.
 */
export function parseVariantParameters(
  attributes: Readonly<Record<string, unknown>> | undefined,
): VariantParameterEditorRow[] {
  if (!attributes) return [];
  return Object.entries(attributes).map(([rawKey, rawEntry], index) => {
    const key = rawKey.trim().toLowerCase();
    if (
      typeof rawEntry === "object" &&
      rawEntry !== null &&
      !Array.isArray(rawEntry)
    ) {
      const candidateName = "name" in rawEntry ? rawEntry.name : undefined;
      const candidateValue = "value" in rawEntry ? rawEntry.value : undefined;
      const name =
        typeof candidateName === "string" ? candidateName : rawKey.trim();
      const value =
        typeof candidateValue === "string"
          ? candidateValue
          : candidateValue === null || candidateValue === undefined
            ? ""
            : String(candidateValue);
      return {
        id: `param-${index}-${key}`,
        key,
        name,
        value,
        keyTouched: true,
      };
    }

    return {
      id: `param-${index}-${key}`,
      key,
      name: rawKey.trim(),
      value:
        rawEntry === null || rawEntry === undefined ? "" : String(rawEntry),
      keyTouched: true,
    };
  });
}

export function validateParameterEditorRows(
  rows: readonly VariantParameterEditorRow[],
): ParameterRowsValidationResult {
  const rowErrors: Record<string, ParameterRowValidationErrors> = {};
  const attributes: VariantAttributes = {};
  const keyCounts = new Map<string, number>();

  for (const row of rows) {
    const k = row.key.trim().toLowerCase();
    if (k.length > 0) {
      keyCounts.set(k, (keyCounts.get(k) ?? 0) + 1);
    }
  }

  let valid = rows.length <= MAX_VARIANT_PARAMETERS;

  for (const row of rows) {
    const normalizedKey = row.key.trim().toLowerCase();
    const trimmedName = row.name.trim();
    const trimmedValue = row.value.trim();

    const errs: {
      key?: ParameterRowErrorKey;
      name?: ParameterRowErrorKey;
      value?: ParameterRowErrorKey;
    } = {};

    if (normalizedKey.length === 0) {
      errs.key = "keyRequired";
    } else if (!VARIANT_PARAMETER_KEY_REGEX.test(normalizedKey)) {
      errs.key = "keyInvalid";
    } else if ((keyCounts.get(normalizedKey) ?? 0) > 1) {
      errs.key = "keyDuplicate";
    }

    if (trimmedName.length === 0) {
      errs.name = "nameRequired";
    }

    if (trimmedValue.length === 0) {
      errs.value = "valueRequired";
    }

    if (errs.key || errs.name || errs.value) {
      rowErrors[row.id] = errs;
      valid = false;
    } else {
      attributes[normalizedKey] = {
        name: trimmedName,
        value: trimmedValue,
      };
    }
  }

  return {
    valid,
    tooMany: rows.length > MAX_VARIANT_PARAMETERS,
    rowErrors,
    attributes,
  };
}
