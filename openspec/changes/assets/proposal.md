## Why

Phase 4 of the ROADMAP ("Assets") gives records their images: every one of the 15 templates declares an **Illustration** field and the Scene template promises images inside its running notes, yet the application has no way to store an image. The `illustration` value is used verbatim as an `<img src>` (so it only works as a hand-typed external URL) and the editor's image button asks for a URL through a browser prompt. The `assets` module is an empty skeleton and the asset-reference type is a placeholder (`packages/schemas/src/templates/vocabulary.ts`: "replaced by the S3 gateway in P4"). The phase's exit criteria: **upload and consult a map through the single door** — S3 is never reachable from outside the app container (ARCHITECTURE §1).

## What Changes

- **Asset gateway** (ARCHITECTURE §6): authenticated users upload images through `PUT /api/assets/*`; the request body is streamed to S3 with zero in-memory buffering of the original, served back as a stream (`GET`), and deleted (`DELETE`). Every data path stays behind the app container — no presigned URL, no S3 address in any URL.
- **Thumbnails**: generated with sharp at upload (WebP), stored in S3 next to the original and served by the gateway; record sheets display the thumbnail, the viewer the original.
- **Asset library**: a list endpoint (newest first, with thumbnails and reference counts) feeding the asset manager; every authenticated account may upload, list and delete, per the P1 access rule.
- **Record ↔ asset links**: an image is always a stored asset. The asset manager (library + upload) replaces the free-text input of the Illustration field and the URL prompt of the editor's image button. A reference is the gateway path of one asset, stored in the existing string fields (`illustration`, markdown `![alt](path)` in prose); other image destinations are refused on save. References are parsed on save into an `asset_references` table, like mentions.
- **Deletion guard**: deleting an asset still referenced by a record is refused with the list of the records using it.
- **Scaled viewer**: activating an image on a record sheet opens it in a dialog scaled to the viewport, with access to the original at natural size.
- **Maximum upload size**: an instance setting edited in the admin panel's Instance tab, default 50 MB.
- **Dev stack**: MinIO joins the dev `docker-compose.yml` as an internal service with no published port; the application reaches S3 through instance configuration (endpoint, bucket, credentials), so production uses the S3 the operator already hosts. ARCHITECTURE §9 is updated accordingly.

Decisions taken with the DM on 2026-12-05 while planning this change:

1. **Scope** — the Illustration field *and* images in prose are covered.
2. **MinIO** — added to the dev compose; in production the application is configured against an externally hosted S3.
3. **Deletion** — refused while the asset is referenced (the "orphan flagged by the audit" branch of ARCHITECTURE §6 is not taken).
4. **Type whitelist** — PNG, JPEG and WebP only. "Map sources" stays in the parking lot until a format is defined.
5. **Reference form** — the gateway path `/api/assets/<id>`, a plain string.
6. **Maximum upload size** — an instance setting edited by an administrator (Admin > Instance), not an environment variable; default 50 MB.
7. **No external images** — the asset reference is the only accepted image destination, in asset fields and in prose; an external image is referenced by a link, never embedded. The instance is not in production yet, so existing external-URL illustrations are not migrated.

Assumptions recorded (minor points, open to revision):

- Uploads are simple PUT; multipart remains parked.
- The reverse-proxy body limit and timeouts (ARCHITECTURE §9) are configured in P6 to at least the instance's maximum upload size.
- The asset manager lists assets by pages, newest first; no name search or renaming.

## Capabilities

### New Capabilities

- `assets`: the S3 gateway (streaming upload with type whitelist and size cap, streaming download with exact `Content-Type`, `nosniff` and controlled `Content-Disposition`, immutable caching, deletion guard), thumbnail generation, the asset list, the maximum-upload-size setting and the instance configuration that addresses S3.
- `record-asset-references`: the reference form (the only accepted image destination), the asset manager (reuse or upload), its use by the Illustration field and the editor's image button, reference tracking parsed on save, the reference check on deletion, and the scaled viewer.

### Modified Capabilities

- `record-editor`: the toolbar's image action opens the asset manager instead of prompting for a URL.
- `accounts-and-admin`: the instance settings gain the maximum upload size, edited in the Instance tab.
- `project-skeleton`: the one-command dev stack also starts an internal MinIO service; the typed instance configuration gains the S3 variables; CI runs a MinIO service for the gateway tests.

## Impact

- **Database**: new `assets` table (ARCHITECTURE §5 shape, plus file name and pixel dimensions) and `asset_references` table (`entity_id`, `asset_id`; rows removed with the record, asset deletion blocked at the database level as well as in the service); one new `settings` key; migration with a fresh-database spec. No record migration — the instance is not in production.
- **Backend**: the `assets` module (storage service over the AWS S3 SDK against MinIO or any S3, controller with raw request body, sharp thumbnails, reference check); `entities` service refuses non-asset image destinations and parses asset references on every save in the same transaction as mentions; the template schema makes the asset-reference field strict; `settings` service and schema gain the maximum upload size; `main.ts` body-parser setup so asset routes never buffer; new stable error codes translated in both i18n catalogs.
- **Frontend**: asset manager dialog (library grid, upload with progress and errors, delete) used by the record form's asset field and the editor toolbar; `IllustrationBanner` uses the thumbnail and opens the viewer; prose images open the viewer; viewer dialog; a maximum-upload-size field in the admin Instance tab. UI work goes through the impeccable skills. All new labels committed in fr and en.
- **Dependencies**: `@aws-sdk/client-s3`, `sharp` (runtime); MinIO image for the dev compose and CI.
- **Config**: `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` added to the shared env schema and `.env.example`.
- **Docs**: ARCHITECTURE §5 (table shape), §6 (whitelist, reference tracking, delete rule) and §9 (MinIO in the dev compose, externally hosted S3 in production); a `docs/assets.md` describing the endpoints, the reference form and the operator setup.
- **Round-trip suite**: the committed images fixture is rewritten to gateway-path images, since the toolbar can no longer produce an external destination.
