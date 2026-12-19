import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/** Postgres tsvector (full-text search): driver round-trips the raw
 * vector text, the application never manipulates it beyond SQL. */
const tsvector = customType<{ data: string; driverData: string }>({
  dataType() {
    return "tsvector";
  },
});

/**
 * Instance-scoped settings (PRE-SPEC.md §2): ui_locale, distance_unit,
 * weight_unit, world_name, calendar.
 */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role", { enum: ["admin", "dm"] })
    .notNull()
    .default("dm"),
  status: text("status", { enum: ["active", "blocked"] })
    .notNull()
    .default("active"),
  /** Per-account UI language (null = instance default from UI_LOCALE). */
  uiLocale: text("ui_locale", { enum: ["en", "fr"] }),
  /** Login name — unique, lowercase; the email stays a profile field. */
  username: text("username").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}, (t) => [uniqueIndex("users_username_uq").on(t.username)]);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  data: jsonb("data").notNull().default({}),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/**
 * Catalog provenance registry (srd-catalog-import capability): the
 * seeded built-in **Internal** source — for records created through the
 * application, immutable name, never disableable — plus as many named
 * external sources as an administrator creates ("Open5e (SRD 5.2)"…),
 * each with an optional attribution note rendered on the attribution
 * page. Disabling only removes a source from import selection; existing
 * badges keep their provenance. Sources are never deleted (records
 * reference them); the Internal row is marked by the `internal` flag.
 */
export const catalogSources = pgTable("catalog_sources", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull().unique(),
  attribution: text("attribution"),
  internal: boolean("internal").notNull().default(false),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
});

/**
 * External reference sources (external-references capability): the
 * deep-link sites (aidedd.org, 5e.tools…) an administrator registers,
 * each with an optional URL template carrying a `{name}` placeholder
 * used to prefill manual additions. Deliberately independent from
 * `catalog_sources` — provenance and deep-link sites have different
 * lifecycles. Disabling hides a source's entries from the catalogue,
 * the Reference channel and the badges without deleting them;
 * re-enabling restores them. Sources are not deletable (entries
 * reference them).
 */
export const externalSources = pgTable("external_sources", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull().unique(),
  urlTemplate: text("url_template"),
  enabled: boolean("enabled").notNull().default(true),
});

/**
 * External reference entries: one deep link per (source, kind, name) —
 * kind is a free value normalized like tags (monster, spell, item…),
 * name is stored verbatim and matched accent/case-insensitively against
 * record titles at render time. Links only — no content is copied from
 * the external sites (GOVERNANCE §4).
 */
export const externalRefs = pgTable("external_refs", {
  id: uuid("id").defaultRandom().primaryKey(),
  sourceId: uuid("source_id")
    .notNull()
    .references(() => externalSources.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  url: text("url").notNull(),
}, (t) => [uniqueIndex("external_refs_entry_uq").on(t.sourceId, t.kind, t.name)]);

export const entities = pgTable("entities", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: text("slug").notNull().unique(),
  type: text("type").notNull(),
  perimeter: text("perimeter", { enum: ["world", "campaign"] }).notNull(),
  title: text("title").notNull(),
  tags: text("tags")
    .array()
    .notNull()
    .default([]),
  fields: jsonb("fields").notNull().default({}),
  /** Authoring reference — carries the user-deletion campaign constraint. */
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  /**
   * Full-text search vector (full-text-search capability): maintained by
   * the application service on every write — title weighted A, the
   * template-declared text field values weighted B — through the ONE
   * fixed `simple_unaccent` configuration (PRE-SPEC §2, decision of
   * 2026-11-09). No DB trigger: the indexed field set is template-driven.
   */
  searchVector: tsvector("search_vector"),
  /**
   * Provenance for the 8 catalog types only (null elsewhere): the
   * built-in Internal source for records created through the
   * application, a named external source for imports. Set at creation
   * and immutable — the single rebind is the confirmed cross-source
   * import overwrite (srd-catalog-import spec).
   */
  sourceId: uuid("source_id").references(() => catalogSources.id),
}, (t) => [index("entities_search_vector_idx").using("gin", t.searchVector)]);

/**
 * Uploaded images (assets capability, ARCHITECTURE §5): one row per
 * object pair in S3 — the original (never rewritten: the id is a random
 * UUID, which licenses the immutable cache policy) and its WebP
 * thumbnail. The type and dimensions come from decoding the bytes, not
 * from the client's declarations.
 */
export const assets = pgTable("assets", {
  id: uuid("id").primaryKey(),
  s3Key: text("s3_key").notNull(),
  thumbnailKey: text("thumbnail_key").notNull(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  /**
   * Organization folder (asset-folders capability): pure metadata —
   * the gateway path never changes, so record references survive any
   * move. SET NULL returns the assets to uncategorized when their
   * folder is deleted; a folder deletion never deletes assets.
   */
  folderId: uuid("folder_id").references(() => folders.id, {
    onDelete: "set null",
  }),
  /** Authoring reference — who uploaded, like entities.created_by. */
  uploadedBy: uuid("uploaded_by").references(() => users.id, {
    onDelete: "set null",
  }),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Organization folders for the asset library (asset-folders capability):
 * flat, named, unique per instance case-insensitively. Pure grouping —
 * the stored objects and the reference paths never depend on them.
 */
export const folders = pgTable("folders", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}, (t) => [uniqueIndex("folders_name_key").on(sql`lower(${t.name})`)]);

/**
 * Record → asset references (record-asset-references capability): the
 * set is recomputed on every record save from the fields (illustration
 * values and image destinations in prose), like mentions. RESTRICT makes
 * "an asset in use is not deletable" a database invariant; CASCADE drops
 * the rows with the record.
 */
export const assetReferences = pgTable(
  "asset_references",
  {
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "restrict" }),
  },
  (t) => [
    primaryKey({ columns: [t.entityId, t.assetId] }),
    // The in-use check and the library counts look up by asset.
    index("asset_references_asset_id_idx").on(t.assetId),
  ],
);

/**
 * Typed relationships. Hierarchy kinds (`campaign`, `chapter`) carry the
 * child→parent link and are unique per child (partial unique index); a
 * target can be attached only once per field — enforced in the database
 * so concurrent attachments cannot double-link a record.
 */
export const relationships = pgTable(
  "relationships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    fromId: uuid("from_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    toId: uuid("to_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
  },
  (t) => [
    uniqueIndex("relationships_target_uq").on(t.fromId, t.kind, t.toId),
    uniqueIndex("relationships_one_ref_uq")
      .on(t.fromId, t.kind)
      .where(sql`kind in ('campaign', 'chapter', 'capital', 'headquarters', 'origin')`),
    index("relationships_to_idx").on(t.toId, t.kind),
  ],
);

/**
 * MCP access tokens (mcp-tokens capability, ARCHITECTURE §5): one row
 * per harness secret. Only the SHA-256 of the secret is stored — the
 * secret is shown to its owner once, at creation. A single scope LEVEL
 * (cumulative: annotate includes read, propose includes both); revocation
 * is a timestamp, the row stays for the list. The lifetime is kept on the
 * row because a rotation restarts it; the expiry is what /mcp enforces.
 */
export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    scope: text("scope", { enum: ["read", "annotate", "propose"] }).notNull(),
    /** The lifetime chosen at creation, in days: what a rotation restarts. */
    lifetimeDays: integer("lifetime_days").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** Creation (or last rotation) plus the lifetime. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("mcp_tokens_account_idx").on(t.accountId)],
);

/**
 * Modification proposals (proposals-and-annotations capability): a set
 * of changes to ONE record, stored and never applied here — the DM
 * accepts or rejects. The content uses the edit form's vocabulary
 * (`{ title?, tags?, fields? }`), checked against the record's template
 * at creation. Deleting the record drops its proposals; deleting the
 * token or the author clears the reference and keeps the row (history).
 */
export const proposals = pgTable(
  "proposals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    content: jsonb("content").notNull(),
    justification: text("justification").notNull(),
    status: text("status", { enum: ["proposed", "accepted", "rejected"] })
      .notNull()
      .default("proposed"),
    sourceTokenId: uuid("source_token_id").references(() => mcpTokens.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /**
     * The decision (review): when, and by which session account, the DM
     * accepted or rejected — both null while the proposal awaits, both
     * written together with the status. Deleting the account clears the
     * reference and keeps the decision.
     */
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (t) => [index("proposals_entity_idx").on(t.entityId)],
);

/**
 * Coherence annotations (proposals-and-annotations capability): a
 * message flagging an inconsistency on ONE record, for the DM to
 * resolve. Never changes the record. Deleting the record drops its
 * annotations; deleting the token or the author clears the reference.
 */
export const annotations = pgTable(
  "annotations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("coherence"),
    message: text("message").notNull(),
    sourceTokenId: uuid("source_token_id").references(() => mcpTokens.id, {
      onDelete: "set null",
    }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    /** The session account that resolved it (review); null until then. */
    resolvedBy: uuid("resolved_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (t) => [index("annotations_entity_idx").on(t.entityId)],
);

/**
 * `@slug` mentions parsed from record bodies on save (PRE-SPEC.md §6).
 * Rows reference the target by slug text — a deleted target keeps its
 * rows so the rendering marks the mention as a dead link.
 */
export const mentions = pgTable(
  "mentions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    targetSlug: text("target_slug").notNull(),
  },
  (t) => [
    index("mentions_entity_idx").on(t.entityId),
    index("mentions_target_idx").on(t.targetSlug),
  ],
);
