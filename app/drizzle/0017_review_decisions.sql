-- Review decisions (proposal-review change, round 1): when, and by
-- which session account, the DM accepted or rejected a proposal — and
-- who resolved an annotation. `proposals.status` and
-- `annotations.resolved_at` already carry the outcome; these columns
-- carry its attribution. The row's created_by names the proposer's
-- account, never the decider.
--
-- Additive only: every column is nullable and no row carries a decision
-- today, so nothing is backfilled. Deleting an account clears the
-- reference and keeps the decision, as it does for the author reference.
ALTER TABLE "proposals" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "decided_by" uuid;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;--> statement-breakpoint
ALTER TABLE "annotations" ADD COLUMN "resolved_by" uuid;--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
