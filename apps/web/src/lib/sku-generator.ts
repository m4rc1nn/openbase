const POLISH_CHAR_MAP: Readonly<Record<string, string>> = {
  ą: "A",
  Ą: "A",
  ć: "C",
  Ć: "C",
  ę: "E",
  Ę: "E",
  ł: "L",
  Ł: "L",
  ń: "N",
  Ń: "N",
  ó: "O",
  Ó: "O",
  ś: "S",
  Ś: "S",
  ź: "Z",
  Ź: "Z",
  ż: "Z",
  Ż: "Z",
};

export function slugifySkuSegment(text: string, maxLength = 32): string {
  const transliterated = [...text]
    .map((ch) => POLISH_CHAR_MAP[ch] ?? ch)
    .join("")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (transliterated.length === 0) {
    return "";
  }

  return transliterated.slice(0, maxLength).replace(/-+$/g, "");
}

export function generateSetSkuFromName(name: string): string {
  const slug = slugifySkuSegment(name, 48);
  if (slug.length === 0) {
    return "";
  }

  const withoutPrefix = slug
    .replace(/^(?:SET|ZESTAW)-+(.+)$/, "$1")
    .slice(0, 32)
    .replace(/-+$/g, "");

  if (withoutPrefix.length === 0) {
    return "";
  }

  return `SET-${withoutPrefix}`;
}

export function generateVariantSku(
  productName: string,
  variantName?: string,
  existingSkus: readonly string[] = [],
): string {
  const productSlug = slugifySkuSegment(productName, 24);
  const variantSlug = variantName ? slugifySkuSegment(variantName, 20) : "";

  const base =
    productSlug &&
    variantSlug &&
    variantSlug !== productSlug &&
    !productSlug.endsWith(variantSlug)
      ? `${productSlug}-${variantSlug}`
      : productSlug || variantSlug;

  if (base.length === 0) {
    return "";
  }

  const normalizedExisting = new Set(
    existingSkus.map((sku) => sku.trim().toUpperCase()).filter(Boolean),
  );
  if (!normalizedExisting.has(base)) {
    return base;
  }

  let suffix = 2;
  while (normalizedExisting.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}
