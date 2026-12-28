CREATE TABLE IF NOT EXISTS "oauth_nonces" (
	"nonce" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_nonces_expires_at_idx" ON "oauth_nonces" USING btree ("expires_at");