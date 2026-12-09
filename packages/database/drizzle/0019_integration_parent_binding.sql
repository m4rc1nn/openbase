ALTER TABLE "integrations" ADD COLUMN IF NOT EXISTS "parent_integration_id" uuid;--> statement-breakpoint
UPDATE "integrations" AS child
SET "parent_integration_id" = (child."config"->>'linkedMarketplaceIntegrationId')::uuid
FROM "integrations" AS parent
WHERE child."parent_integration_id" IS NULL
  AND child."type" = 'COURIER'
  AND upper(child."provider") = 'ALLEGRO_WZA'
  AND (child."config"->>'linkedMarketplaceIntegrationId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  AND parent."id" = (child."config"->>'linkedMarketplaceIntegrationId')::uuid
  AND parent."account_id" = child."account_id"
  AND parent."id" <> child."id";--> statement-breakpoint
WITH ranked_active_bound AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "account_id", "parent_integration_id"
      ORDER BY "updated_at" DESC, "created_at" DESC, "id" DESC
    ) AS rn
  FROM "integrations"
  WHERE "parent_integration_id" IS NOT NULL
    AND "type" = 'COURIER'
    AND "status" = 'ACTIVE'
)
UPDATE "integrations" AS target
SET "status" = 'INACTIVE',
    "updated_at" = now()
FROM ranked_active_bound
WHERE target."id" = ranked_active_bound."id"
  AND ranked_active_bound.rn > 1;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'integrations_no_self_parent_chk'
  ) THEN
    ALTER TABLE "integrations"
      ADD CONSTRAINT "integrations_no_self_parent_chk"
      CHECK ("parent_integration_id" IS NULL OR "parent_integration_id" <> "id");
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'integrations_account_parent_fk'
  ) THEN
    ALTER TABLE "integrations"
      ADD CONSTRAINT "integrations_account_parent_fk"
      FOREIGN KEY ("account_id", "parent_integration_id")
      REFERENCES "public"."integrations"("account_id", "id")
      ON DELETE restrict
      ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "integrations_account_parent_idx"
  ON "integrations" USING btree ("account_id", "parent_integration_id")
  WHERE "parent_integration_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "integrations_active_parent_courier_uidx"
  ON "integrations" USING btree ("account_id", "parent_integration_id")
  WHERE "parent_integration_id" IS NOT NULL AND "type" = 'COURIER' AND "status" = 'ACTIVE';
