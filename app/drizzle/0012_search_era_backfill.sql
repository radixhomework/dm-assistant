-- Search index of the calendar dates' `era` (round 5 of
-- search-and-catalogs, DM decision 2026-12-05). The shared text-field
-- selection (app/src/search/search-index.ts, `textFields`) now reads the
-- `era` of a record's calendar dates — the free short text of the
-- registry's calendar date vocabulary — alongside the prose and
-- short-text keys. The service computes the vector of every new write
-- with that selection; this backfill gives the records written before it
-- the same vector, so "Age of Wolves" finds the events of that era
-- whether they were saved before or after.
--
-- The expression is the one of 0009_search_vector (title weighted A, the
-- prose field values weighted B) plus the `era` values in the same B
-- weight. The key list mirrors proseFieldKeys (packages/schemas) and
-- the era extraction mirrors `eraOf`; both are drift-guarded by a test
-- (search-index.test.ts).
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
  ), '')), 'B');
