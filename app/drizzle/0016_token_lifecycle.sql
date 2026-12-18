-- Token lifetime (mcp-token-lifecycle change): a token carries the
-- lifetime chosen at creation and the expiry /mcp enforces.
--
-- Two steps, so a stack that already holds tokens keeps them: the
-- columns arrive nullable, the existing rows get the default lifetime
-- counted from their creation (90 days — the form's default), then the
-- columns become NOT NULL.
ALTER TABLE "mcp_tokens" ADD COLUMN "lifetime_days" integer;
--> statement-breakpoint
ALTER TABLE "mcp_tokens" ADD COLUMN "expires_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "mcp_tokens"
SET "lifetime_days" = 90,
    "expires_at" = "created_at" + interval '90 days'
WHERE "lifetime_days" IS NULL OR "expires_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "mcp_tokens" ALTER COLUMN "lifetime_days" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "mcp_tokens" ALTER COLUMN "expires_at" SET NOT NULL;
