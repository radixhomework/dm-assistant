-- MCP server (mcp-server capability, ROADMAP phase 5 / round 2): the
-- access tokens of the AI harnesses, and the two things a harness can
-- create — a modification proposal and a coherence annotation.
--
-- GOVERNANCE / charter: the harness never writes a record. Its writes
-- land in `proposals` and `annotations` only, and the DM decides.
--
-- One `mcp_tokens` row per harness secret. Only the SHA-256 of the
-- secret is stored: the secret is shown to its owner once, at creation.
-- The scope is a single cumulative LEVEL (read < annotate < propose);
-- revocation is a timestamp — the row stays so the owner's list keeps
-- showing it. Deleting the account deletes its tokens.
CREATE TABLE "mcp_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"scope" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "mcp_tokens_scope_check" CHECK ("scope" in ('read', 'annotate', 'propose')),
	CONSTRAINT "mcp_tokens_account_id_users_id_fk" FOREIGN KEY ("account_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_tokens_token_hash_unique" ON "mcp_tokens" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX "mcp_tokens_account_idx" ON "mcp_tokens" USING btree ("account_id");
--> statement-breakpoint
-- A proposal is a set of changes to ONE record, in the edit form's
-- vocabulary, stored and never applied here. Deleting the record drops
-- its proposals; deleting the token or the author clears the reference
-- and keeps the row — history survives its author.
CREATE TABLE "proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_id" uuid NOT NULL,
	"content" jsonb NOT NULL,
	"justification" text NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"source_token_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposals_status_check" CHECK ("status" in ('proposed', 'accepted', 'rejected')),
	CONSTRAINT "proposals_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
	CONSTRAINT "proposals_source_token_id_mcp_tokens_id_fk" FOREIGN KEY ("source_token_id") REFERENCES "mcp_tokens"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
	CONSTRAINT "proposals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION
);
--> statement-breakpoint
CREATE INDEX "proposals_entity_idx" ON "proposals" USING btree ("entity_id");
--> statement-breakpoint
-- An annotation flags an inconsistency on ONE record for the DM. It
-- never changes the record; resolving it is the DM's act.
CREATE TABLE "annotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" text DEFAULT 'coherence' NOT NULL,
	"message" text NOT NULL,
	"source_token_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "annotations_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
	CONSTRAINT "annotations_source_token_id_mcp_tokens_id_fk" FOREIGN KEY ("source_token_id") REFERENCES "mcp_tokens"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
	CONSTRAINT "annotations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION
);
--> statement-breakpoint
CREATE INDEX "annotations_entity_idx" ON "annotations" USING btree ("entity_id");
