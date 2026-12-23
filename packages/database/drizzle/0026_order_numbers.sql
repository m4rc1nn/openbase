CREATE SEQUENCE "public"."order_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 10001 CACHE 1;--> statement-breakpoint
-- Set the volatile default separately so adding the column does not rewrite orders.
ALTER TABLE "orders" ADD COLUMN "order_number" bigint;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "order_number" SET DEFAULT nextval('order_number_seq');
-- db:migrate backfills existing rows and creates the concurrent index after commit.
