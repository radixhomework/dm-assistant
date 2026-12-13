-- Asset folders (asset-folders capability, round 1): flat organization
-- folders for the library. Pure grouping — the gateway path of an asset
-- is `/api/assets/<uuid>` and never carries the folder, so moving an
-- asset updates only this metadata and every record reference keeps
-- resolving. Names are unique per instance case-insensitively.
CREATE TABLE "folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "folders_name_key" ON "folders" USING btree (lower("name"));
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "folder_id" uuid;
--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_folder_id_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
--> statement-breakpoint
CREATE INDEX "assets_folder_id_idx" ON "assets" USING btree ("folder_id");
