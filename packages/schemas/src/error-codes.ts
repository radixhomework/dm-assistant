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
  // Assets (the S3 gateway): upload refusals, the missing-asset answer
  // and the deletion guard naming the records in use.
  "asset_id_invalid",
  "asset_id_taken",
  "asset_too_large",
  "asset_type_unsupported",
  "asset_not_found",
  "asset_in_use",
  // Asset folders (asset-folders capability): name uniqueness and
  // shape, and the unknown-folder answer shared by the CRUD and the
  // upload destination.
  "folder_name_taken",
  "folder_name_invalid",
  "folder_not_found",
  // MCP tokens (mcp-tokens capability): the one-time secret answer and
  // the unknown-token refusal (a token of another account is unknown).
  "mcp_token_invalid",
  // MCP tools (mcp-server capability): a token below the tool's scope.
  "mcp_scope_insufficient",
  // The MCP tool arguments the server's own schema refused.
  "mcp_arguments_invalid",
  // Proposals and annotations (proposals-and-annotations capability):
  // a content or message the creation service refuses.
  "proposal_content_invalid",
  "proposal_justification_invalid",
  "annotation_message_invalid",
  "mcp_token_not_found",
  "mcp_token_revoked",
  // The review (proposals-and-annotations capability): an unknown item,
  // and a second decision on one already decided.
  "proposal_not_found",
  "proposal_already_decided",
  "annotation_not_found",
  "annotation_already_resolved",
  // Backups (backups-and-restore, on-demand-backup): an archive could
  // not be streamed; a backup on demand was asked for while one runs;
  // none can run without a backup bucket; the named one is not stored.
  "backup_download_failed",
  "backup_running",
  "backup_not_configured",
  "backup_not_found",
] as const;
export type ErrorCode = (typeof errorCodes)[number];