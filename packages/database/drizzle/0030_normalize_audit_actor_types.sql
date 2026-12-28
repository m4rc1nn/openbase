UPDATE "inventory_movements"
SET "actor_type" = UPPER("actor_type")
WHERE "actor_type" IN ('user', 'api_key', 'system', 'workflow', 'webhook');--> statement-breakpoint
UPDATE "order_status_history"
SET "actor_type" = UPPER("actor_type")
WHERE "actor_type" IN ('user', 'api_key', 'system', 'workflow', 'webhook');--> statement-breakpoint
UPDATE "audit_logs"
SET "actor_type" = UPPER("actor_type")
WHERE "actor_type" IN ('user', 'api_key', 'system', 'workflow', 'webhook');--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'inventory_movements_actor_type_chk'
  ) THEN
    ALTER TABLE "inventory_movements"
      ADD CONSTRAINT "inventory_movements_actor_type_chk"
      CHECK ("actor_type" IN ('USER', 'API_KEY', 'SYSTEM', 'WORKFLOW', 'WEBHOOK'));
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'order_status_history_actor_type_chk'
  ) THEN
    ALTER TABLE "order_status_history"
      ADD CONSTRAINT "order_status_history_actor_type_chk"
      CHECK ("actor_type" IN ('USER', 'API_KEY', 'SYSTEM', 'WORKFLOW', 'WEBHOOK'));
  END IF;
END $$;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_actor_type_chk'
  ) THEN
    ALTER TABLE "audit_logs"
      ADD CONSTRAINT "audit_logs_actor_type_chk"
      CHECK ("actor_type" IN ('USER', 'API_KEY', 'SYSTEM', 'WORKFLOW', 'WEBHOOK'));
  END IF;
END $$;
