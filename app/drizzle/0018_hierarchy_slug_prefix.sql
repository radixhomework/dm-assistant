-- Hierarchy slug prefix (hierarchy-slug-prefix change, DM issue #28):
-- the slug of a campaign, a chapter and a scene now starts with its type
-- (`campaign-`, `chapter-`, `scene-`), so the three hierarchy types stop
-- sharing the Lore records' namespace. The application service guarantees
-- the prefix on every creation; this migration brings the records written
-- before the rule under it.
--
-- A renamed slug takes its mentions along. A mention is the literal
-- `@slug` inside the prose of the records that reference it, mirrored in
-- `mentions.target_slug`: the mention table, the prose keys of the
-- mentioning records and the fields of the pending proposals follow, or
-- every mention of a renamed record would become a dead link. The prose
-- key list mirrors proseFieldKeys (packages/schemas) and the pattern
-- mirrors parseMentionSlugs (entities.service.ts), both drift-guarded by
-- hierarchy-slug-prefix.spec.ts.
--
-- A prefixed slug another record already holds (a Lore record may carry
-- it) gets a numeric suffix rather than failing the unique index: the
-- migration never refuses the startup. The `updated_at` of a record whose
-- prose is rewritten stays — the DM did not edit it.

CREATE OR REPLACE FUNCTION pg_temp.rewrite_mentions(fields jsonb, pattern text, replacement text) RETURNS jsonb AS $$
  SELECT coalesce(
    fields || (
      SELECT jsonb_object_agg(
        k.key,
        to_jsonb(regexp_replace(k.value #>> '{}', pattern, replacement, 'g'))
      )
      FROM jsonb_each(fields) k
      WHERE jsonb_typeof(k.value) = 'string'
        AND k.key IN ('physical_traits', 'public_description', 'private_description', 'dm_summary', 'traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions', 'running_notes', 'pitch', 'characteristics', 'commerce')
        AND k.value #>> '{}' ~ pattern
    ),
    fields
  );
$$ LANGUAGE sql immutable;--> statement-breakpoint

-- A session table: the search vectors of the rewritten records follow at
-- the end. No ON COMMIT DROP — the statements may run outside a single
-- transaction (the migration spec does), and the block empties it first.
CREATE TEMP TABLE IF NOT EXISTS rewritten_records (id uuid PRIMARY KEY);--> statement-breakpoint

DO $$
DECLARE
  r RECORD;
  candidate text;
  new_slug text;
  suffix integer;
  pattern text;
BEGIN
  DELETE FROM rewritten_records;

  FOR r IN
    SELECT id, type, slug FROM entities
    WHERE type IN ('campaign', 'chapter', 'scene')
    ORDER BY type, slug
  LOOP
    -- Already under the rule: nothing to do.
    IF left(r.slug, length(r.type) + 1) = r.type || '-' THEN
      CONTINUE;
    END IF;

    candidate := r.type || '-' || r.slug;
    new_slug := candidate;
    suffix := 1;
    WHILE EXISTS (SELECT 1 FROM entities WHERE slug = new_slug) LOOP
      suffix := suffix + 1;
      new_slug := candidate || '-' || suffix;
    END LOOP;

    -- The mention grammar: `@slug` at a word start, followed by a
    -- separator or the end — an email (user@slug) is left alone.
    pattern := '(^|[^a-zA-Z0-9-])@' || r.slug || '(?![a-zA-Z0-9-])';

    UPDATE mentions SET target_slug = new_slug WHERE target_slug = r.slug;

    -- A record may mention itself (`@own-slug` in its own prose): every
    -- record is a candidate.
    WITH rewritten AS (
      UPDATE entities e
      SET fields = pg_temp.rewrite_mentions(e.fields, pattern, '\1@' || new_slug)
      WHERE e.fields::text LIKE '%@' || r.slug || '%'
        AND EXISTS (
          SELECT 1 FROM jsonb_each(e.fields) k
          WHERE jsonb_typeof(k.value) = 'string'
            AND k.key IN ('physical_traits', 'public_description', 'private_description', 'dm_summary', 'traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions', 'running_notes', 'pitch', 'characteristics', 'commerce')
            AND k.value #>> '{}' ~ pattern
        )
      RETURNING e.id
    )
    INSERT INTO rewritten_records SELECT id FROM rewritten ON CONFLICT DO NOTHING;

    UPDATE proposals p
    SET content = jsonb_set(p.content, '{fields}', pg_temp.rewrite_mentions(p.content->'fields', pattern, '\1@' || new_slug))
    WHERE p.status = 'proposed'
      AND jsonb_typeof(p.content->'fields') = 'object'
      AND (p.content->'fields')::text LIKE '%@' || r.slug || '%';

    UPDATE entities SET slug = new_slug WHERE id = r.id;
  END LOOP;
END;
$$;--> statement-breakpoint

-- The search vector reads the prose text (0009, 0012): a rewritten
-- mention changes it, so the vectors follow — the expression is the one
-- of 0012_search_era_backfill.
UPDATE "entities" SET "search_vector" =
  setweight(to_tsvector('simple_unaccent', "title"), 'A') ||
  setweight(to_tsvector('simple_unaccent', coalesce((
    SELECT string_agg("value", E'\n')
    FROM jsonb_each_text("fields")
    WHERE "key" IN ('physical_traits', 'public_description', 'private_description', 'dm_summary', 'traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions', 'running_notes', 'pitch', 'characteristics', 'commerce')
  ), '') || E'\n' || coalesce((
    SELECT string_agg(d.value->>'era', E'\n')
    FROM jsonb_each("fields") d
    WHERE jsonb_typeof(d.value) = 'object'
  ), '')), 'B')
WHERE "id" IN (SELECT id FROM rewritten_records);
