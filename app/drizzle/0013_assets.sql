-- Assets (assets capability, ROADMAP phase 4 / round 1): uploaded images
-- and their record references.
--
-- One `assets` row per upload: the original object in S3 (never
-- rewritten — the id is a random UUID chosen by the client, which
-- licenses the immutable cache policy) and the WebP thumbnail generated
-- at upload. The content type and pixel dimensions come from decoding
-- the bytes, never from what the client declared. GOVERNANCE/charter:
-- the application stores the DM's files, it generates no content.
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"s3_key" text NOT NULL,
	"thumbnail_key" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION
);
--> statement-breakpoint
-- Record → asset references, recomputed on every record save like the
-- mentions. RESTRICT turns "an asset in use is not deletable" into a
-- database invariant; CASCADE drops the rows with the record.
CREATE TABLE "asset_references" (
	"entity_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	CONSTRAINT "asset_references_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "entities"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
	CONSTRAINT "asset_references_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
	CONSTRAINT "asset_references_pk" PRIMARY KEY("entity_id","asset_id")
);
--> statement-breakpoint
CREATE INDEX "asset_references_asset_id_idx" ON "asset_references" USING btree ("asset_id");
