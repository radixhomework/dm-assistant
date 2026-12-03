/**
 * Stable API error codes (PRE-SPEC §1): the backend never returns a
 * formatted human message — the client translates the code through its
 * i18n catalogs (`errors.<code>`). The list is the contract; a code
 * emitted by the backend must appear here.
 */

export const errorCodes = [
  // Entities: template validation, search query parsing.
  "fields_invalid",
  "invalid_query",
  // Catalog provenance (srd-catalog-import): registry invariants and
  // the imported-record read-only guard.
  "source_immutable",
  "source_name_taken",
  "source_not_allowed",
  "source_readonly",
  // Catalog import: origin handling and dataset validation. The
  // endpoint-URL origin is dormant (2026-11-29) — its two origin codes
  // stay in the contract for the revival change.
  "import_invalid_payload",
  "import_url_disabled",
  "import_url_refused",
  "import_endpoint_unreachable",
  // External references (deep-link catalogue): registry invariants.
  // The bulk import reuses import_invalid_payload for an unusable file.
  "external_source_name_taken",
] as const;
export type ErrorCode = (typeof errorCodes)[number];