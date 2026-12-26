UPDATE "product_variants"
SET
  "sku_generated" = CASE
    WHEN "attributes"->'skuGenerated' = 'true'::jsonb THEN true
    WHEN LOWER(COALESCE("attributes"->'skugenerated'->>'value', '')) = 'true' THEN true
    ELSE "sku_generated"
  END,
  "external_sku" = CASE
    WHEN "external_sku" IS NULL
      AND "attributes" ? 'externalSku'
      AND jsonb_typeof("attributes"->'externalSku') = 'string'
      AND BTRIM("attributes"->>'externalSku') <> ''
    THEN BTRIM("attributes"->>'externalSku')
    ELSE "external_sku"
  END,
  "attributes" = "attributes" - 'skuGenerated' - 'skugenerated' - 'externalSku'
WHERE
  "attributes" ?| ARRAY['skuGenerated', 'skugenerated', 'externalSku'];
