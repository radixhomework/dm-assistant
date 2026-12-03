-- External references (external-references capability, round 4 of
-- search-and-catalogs): the deep-link catalogue — a registry of
-- reference sites (aidedd.org, 5e.tools…) carrying an optional URL
-- template with a `{name}` placeholder for manual-add prefill, and one
-- entry per (source, kind, name) holding the deep link only (no content
-- is copied from the sites, GOVERNANCE §4). The registry is
-- deliberately independent from catalog_sources: provenance and
-- deep-link sites have different lifecycles. Disabling a source hides
-- its entries from the catalogue, the Reference channel and the badges
-- without deleting them; re-enabling restores them. Sources are not
-- deletable (entries reference them); the (source, kind, name)
-- uniqueness makes the bulk import idempotent — an import updates the
-- same-kind same-name entries, creates the others, deletes nothing.
CREATE TABLE "external_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"url_template" text,
	"enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "external_sources_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "external_refs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	CONSTRAINT "external_refs_source_id_external_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "external_sources"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint
CREATE UNIQUE INDEX "external_refs_entry_uq" ON "external_refs" USING btree ("source_id","kind","name");
