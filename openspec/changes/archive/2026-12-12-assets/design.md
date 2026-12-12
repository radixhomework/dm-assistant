## Context

See `proposal.md` — Why. What shapes the approach:

- **No asset code exists.** `app/src/assets/assets.module.ts` is an empty module skeleton; `assetReferenceSchema` is `z.string().max(400)` documented as a P4 placeholder; the form renders the `illustration` field as a text input (`field-classify.ts` keys the kind on `key === "illustration"`) and `IllustrationBanner` uses the value verbatim as `<img src>`. The editor's image button calls `window.prompt` (`prose-editor.tsx`) and inserts `setImage({ src })`.
- **Records are saved through one service.** `EntitiesService` already recomputes derived data on every save in the same transaction (`replaceMentions`: delete-then-insert from the record's prose fields). Asset references follow that pattern.
- **Body parsing.** `main.ts` lets Nest register the default body parsers; session and static files are mounted as Express middleware before init. Existing uploads (catalog and reference imports) go through multer (`FileInterceptor`), which is independent of the JSON parsers.
- **Infra.** `docker-compose.yml` holds `app` + `postgres`; CI runs a Postgres service container; `.env.example` documents five variables; `envSchema` lives in `packages/schemas` and every value has a development default.
- **Constraints.** ARCHITECTURE §1 single door, §6 gateway contract (streaming, whitelist, `nosniff`, `Content-Disposition`, immutable cache, simple PUT), charter: no content generation — assets are the DM's files, the application only stores, resizes and serves them.

## Goals / Non-Goals

**Goals:**

- The browser only ever talks to the app origin for images; the S3 address never appears in a URL or in the PWA build.
- Referential integrity between records and assets that holds even if a code path bypasses the service (database-level).
- The markdown round-trip stays byte-for-byte with asset images (the reference is a plain path).
- One storage client that works against MinIO in development and the operator's S3 in production.

**Non-Goals:**

- Multipart/chunked upload, presigned URLs, map tiles, clickable map markers, an orphan-asset audit, asset tools on the MCP — parking lot / P5.
- Migrating existing external-URL illustrations to assets.
- The reverse-proxy body limit and upload timeouts (P6).

## Decisions

### D1 — A reference is the gateway path, stored as a plain string

An asset reference is `/api/assets/<uuid>`: the `illustration` value, or the image destination in markdown. It stays a string field, so the markdown round-trip is untouched by the reference form and records need no migration (the instance is not in production).

- *Alternative: a structured value `{ assetId }`.* Breaks the string contract of the field type, complicates the markdown image node, and costs a migration and a custom serializer for no gain.
- **Strict form (DM decision 7).** It is the only accepted image destination. `assetReferenceSchema` becomes a regex on the exact path form, so the template validation rejects any other `illustration` value. Prose is free text, so its images are checked by the same parser at save: an image destination that is not an asset path refuses the save (`fields_invalid`). Links to external sites are unaffected — an external image is referenced by a link, never embedded.
- `parseAssetReferences` extracts the references — the values of asset-typed fields and the image destinations of prose fields — and reports foreign destinations separately. Prose images are read the way the editor reads them, since a hand-written scanner kept diverging from the renderer on each review pass (PR reviews of 2026-12-10 to 2026-12-12): the editor's own Markdown lexer (`marked`, the parser behind `@tiptap/markdown`) fed the tokenizers the editor registers — TipTap's table tokenizer, and the typed-block and reference tokenizers, which both sides share through `packages/schemas/src/prose-markdown.ts` — and, for the images the editor reads from block-level HTML, an HTML5 parser (`parse5`) applying its `img[src]` rule. One rule covers Markdown and HTML alike: the destination is the exact asset path, or it is foreign. The scan reproduces the editor's tokenization, not its document model — an image that model would drop stays tracked, which harms nothing. The function lives in the app, beside the reference maintenance that calls it (`app/src/assets/asset-references.ts`); the app therefore holds `marked`, `parse5` and the table tokenizer's package, `@tiptap/extension-table`. Asset-typed fields are listed by a new `assetFieldKeys` set (`illustration`) in `packages/schemas`, mirroring `proseFieldKeys`, which also lists the prose fields. The committed `images.md` round-trip fixture is rewritten with asset paths, since the toolbar can no longer produce anything else.

### D2 — Client-chosen UUID, `PUT /api/assets/:id/:fileName`, no overwrite

The browser generates the UUID (`crypto.randomUUID()`); the server validates it and refuses a used identifier (409 `asset_id_taken`). Object keys are `assets/<id>/original` and `assets/<id>/thumbnail.webp`.

- *Why:* ARCHITECTURE §6 says `PUT`; a PUT needs a client-known identity; a random id that is never reused makes every object immutable, which is what licenses `Cache-Control: immutable` without content hashing.
- *Alternative: server-generated id through `POST`.* Departs from the documented contract for no benefit. *Alternative: content-hash identity.* Requires buffering or a second pass — contradicting zero-buffer streaming.
- The file name is a path segment (basename, no separators, bounded length), kept as metadata for `Content-Disposition`; it never reaches the object key.
- **Upload throttle (task 5.9).** The upload route declares `@Throttle({ default: { limit: 30, ttl: 60_000 } })` — thirty uploads a minute per account, far above a manager that sends one file at a time — the way the auth routes declare theirs. Nothing enforces it until the hardening work (ROADMAP P6) wires the throttler guard; the threshold is the DM's to confirm or change then.

### D3 — `@aws-sdk/client-s3` against any S3 endpoint

One client, `forcePathStyle`, custom endpoint, shared `NodeHttpHandler` agent with keep-alive (ARCHITECTURE §6: reused agent). Works with MinIO and with the operator's production S3 without an abstraction layer.

- *Alternative: the `minio` client.* MinIO-centric; the DM stated production uses an S3 hosted elsewhere.
- The bucket is ensured lazily (`HeadBucket` → `CreateBucket`) on the first storage operation, so an unreachable storage never blocks startup (spec: configuration validity does not depend on reachability).

### D4 — Verify by decoding, after streaming to storage

The upload is streamed straight into `PutObjectCommand` (the request stream as body). The stored object is then read back as a stream and decoded by sharp (`metadata()`), which decides the type from the bytes, yields the pixel dimensions and rejects anything undecodable — SVG, executables, truncated files. A refused upload deletes the object. Only after the thumbnail is written does the `assets` row exist.

- *Why not sniff magic bytes before storing?* Accepts truncated or corrupt files that will not display. *Why not buffer to decode first?* Violates zero-buffer for the original.
- *Trade-off:* a stored-but-unverified object exists for the duration of the read-back; a crash in that window leaves an object without a row. Accepted — it is unreachable through the gateway (404, no row) and harmless; the audit of orphan objects belongs to P5 if wanted.
- The size cap is enforced twice: a `Content-Length` above the cap is refused before any byte moves, and a counting `Transform` aborts the stream and deletes the partial object when a body crosses it in flight.
- **Known length required (round 1 finding).** The AWS SDK refuses a stream of unknown length (`MissingContentLength`): S3 takes a stream only against a declared length. Browsers always send one, so the PWA is unaffected; a client that sends none (a chunked body) is spooled to a temporary file first — on disk, the memory story holds — and the file streams to the store with its measured length. *Alternative: refuse with 411.* Simplest, but gives up the specified cut-short behaviour for no gain.
- **Refused uploads drain the request (round 1 finding).** When the gateway refuses an upload while the client is still sending, closing the connection resets it and the client reports a network failure instead of the reason. The controller drains and discards the unread bytes (no memory; the server's request timeout bounds a client that never stops) so the 413/415 answer is read cleanly.
- **The cap is an instance setting** (DM decision 6): a `settings` key edited through the existing admin settings endpoint and Instance tab, in MB (1–4096), read on every upload and defaulting to 50 MB. An operator-level environment variable was rejected because the DM wants to change it from the panel. A stored value that is not a positive integer falls back to the default, like the unit settings.

### D5 — `bodyParser: false`, parsers registered by the bootstrap

`NestFactory.create(..., { bodyParser: false })`, then `express.json({ limit })` and `express.urlencoded()` registered in `main.ts` behind a predicate that skips `/api/assets/*`. JSON routes keep today's behaviour, asset routes see the raw stream.

- *Alternative: rely on content-type matching* (the JSON parser already skips `image/png`).* True today, but silent: a client sending `application/json` to the upload route would get its body consumed. The predicate makes the contract explicit (ARCHITECTURE §6: "parsers disabled on these routes").

### D6 — Verification and thumbnails from a buffer read back once

The stored object is read back once, as one buffer bounded by the cap, and decoded with sharp: `metadata()` gives the type and the dimensions, the resize pipeline proves the pixels decode (a truncated file fails here) and yields the thumbnail — fit 1024 × 1024 without enlargement, WebP quality 80, first page of animated inputs, EXIF orientation honored. `limitInputPixels` is set to 100 MP; a larger image is refused and its object deleted. The row is written only after both objects exist.

- **Why a buffer and not a stream (round 1 finding):** the design planned to feed sharp the read-back stream; sharp 0.35 accepts no stream as input (only buffers and paths). *Alternative: a temporary file and a path input.* Trades memory for disk I/O per upload for no gain at a 50 MB cap.
- *Trade-off:* the verification pass holds one file of at most the cap's size in memory per concurrent upload. The upload path itself stays streamed (measured: 438 KB of growth for a 12 MB upload). Accepted at this cap; a much larger one would call for the temporary-file alternative.

### D7 — `asset_references` table with `ON DELETE RESTRICT`

**R1 window (PR review of 2026-12-06).** Between this round and R2, a record could otherwise hold a gateway path that no `asset_references` row tracks — and the deletion guard would let its asset disappear. Rather than weaken the documented refusal, the R1 guard refuses the paths outright: `targetsAssetGateway` resolves a value the way the renderer would — dot segments normalized, angle-bracketed and percent-encoded destinations decoded, absolute URLs reduced to their pathname — and `assetReferenceSchema` plus the prose image check reject everything that lands on the gateway (links and other destinations stay fine). No record can hold an untracked reference; task 7.6 sweeps the store at R2 deployment as insurance. Round 2 replaces the guard with the tracked reference form.

```sql
asset_references (entity_id uuid REFERENCES entities ON DELETE CASCADE,
                  asset_id   uuid REFERENCES assets   ON DELETE RESTRICT,
                  PRIMARY KEY (entity_id, asset_id))
```

`assets` follows the ARCHITECTURE §5 shape plus `file_name`, `width`, `height`, `uploaded_by`.

- **Tracking:** `replaceAssetReferences` in `EntitiesService`, next to `replaceMentions`, same transaction: delete-then-insert of the ids parsed from `fields`. Existence is checked first — an unknown id refuses the save (`asset_not_found`), which also keeps the FK from ever failing.
- **Deletion:** the assets service counts references joined with `entities`; a non-empty set answers 409 `asset_in_use` with `{ records: [{ slug, title }] }`. The service check gives the useful answer; the FK is the backstop (the invariant lives in the data, not in the controller). Deletion removes the row in a transaction, then the two objects; an object deletion that fails is logged — an object without a row is unreachable. The writers and the deletion synchronize on the asset row (PR review of 2026-12-11): a save and the sweep hold the assets they reference for share, so a deletion racing them waits, or answers the refusal itself when it landed first (`asset_not_found`, a dangling reference reported); a reference landing under a deletion meets the `RESTRICT`, which the service translates into the same 409.
- *Alternative: parse fields at deletion time, no table.* Works for the check but cannot be enforced by the database, needs a scan of every record, and gives no per-asset reference count for the library.

### D8 — One asset manager, two entry points

A single `AssetManager` dialog (library grid, newest first, paged; upload with progress through `XMLHttpRequest` — `fetch` has no upload progress; translated errors; a per-asset delete action with confirmation). Opening on the library makes *reuse* the first gesture, and *upload* the second: a completed upload puts the new asset at the top, already chosen. It is used by:

- the record form: the `asset` field kind renders an `AssetField` (thumbnail preview, remove, choose) instead of the text input; choosing writes the asset path into the field's draft value;
- the editor toolbar: `ProseEditor` receives an `onPickImage: () => Promise<PickedAsset | null>` prop; the image button awaits it and inserts the node — the editor stays free of dialog code and of `window.prompt`, and stays testable with a stub;
- the manager writes nothing to the record: the upload goes straight to `PUT /api/assets/:id/:fileName`, and the form or editor only receives the chosen asset (the edit-session draft rule of `record-editor` is preserved).

The reading view renders markdown itself, so every image is rendered with the thumbnail as `src`, as a button opening the `ImageViewer` dialog (original scaled to the viewport, natural-size toggle, Escape closes); an image whose thumbnail fails to load shows its alternative text and is inert. `IllustrationBanner` becomes a button with the same viewer. Manager and viewer are designed and built through the impeccable skills (`.agents/skills/impeccable/`), on the inherited RadixHomeWork theme.

### D9 — Serving: pass-through ETag, `immutable`, conditional 304

**Socket release (PR review of 2026-12-06).** `Readable.from` does not propagate destruction to an unread source, so a 304 answer or a client walking away mid-transfer would keep the S3 response — and its pooled socket — busy. `StorageService.get` returns a `close()` that destroys the raw SDK body; the 304 path calls it, and the response's `close` event releases it on cancellation.

`GetObjectCommand`'s body is piped to the response with the stored content type, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline; filename="…"`, `Cache-Control: private, max-age=31536000, immutable` and S3's `ETag`; `If-None-Match` matching answers 304. Assets are never rewritten (D2), so immutability is sound.

- *Trade-off:* a browser that cached an image never asks again for a year — a since-blocked account keeps its local copy. Accepted: same as any static resource behind a login; P6's offline asset cache shares the assumption.

### D10 — Rounds

Two rounds, one branch each, main deployable at each round end (the P3 convention):

- **R1 `feat/assets-gateway`** — configuration, dev compose, CI service, migration, storage service, gateway, thumbnails, library listing, deletion, the maximum-upload-size setting (backend and admin field), docs. No record form changes.
- **R2 `feat/record-asset-references`** — strict reference form, reference tracking and the refusal of foreign image destinations in the entities service, asset manager, editor image action, viewer, round-trip fixture, error codes and i18n.

## Risks / Trade-offs

- [Streaming an unknown-length body to S3 is rejected by the SDK] → Confirmed in R1 (`MissingContentLength`). Handled by the spool-to-file path (D4); verified by the integration spec with a chunked upload, both cut short at the cap and passing under it.
- [`sharp` native binary in the Docker build] → Prebuilt binaries ship as optional dependencies and `npm ci` installs them in the build stage, copied to the runtime stage. Verified in R1: the image builds and produces a 1024 × 512 WebP thumbnail inside the container; the Dockerfile needed no change.
- [Gateway integration specs need a real S3 in CI and locally] → A `minio` service container in CI, a throwaway MinIO for local runs (documented in `docs/assets.md`); the specs skip explicitly, not silently, when `S3_TEST_ENDPOINT` is absent.
- [Existing records on development databases hold external-URL illustrations] → Now invalid: their next save is refused as an invalid field until the illustration is replaced. Accepted by the DM (no production instance). `img-src 'self'` in the P6 CSP is then exact, with no exception.
- [Existing prose on development databases may embed external images] → Same: refused at the next save, with the field named by the validation error.
- [MinIO image tag drift] → Pin the tag in compose and CI; upgrade deliberately.
- [Deletion race] → Two concurrent deletions: the second finds no row (404); a save referencing an asset being deleted fails the existence check or the FK — both refuse, nothing dangles.

## Migration Plan

Additive: a migration creates two tables; new configuration variables have development defaults; compose adds one internal service. Deploy as usual (image rebuilt on the instance). Rollback: deploy the previous image — the tables and objects stay unused; drop them by hand only if the change is abandoned.

## Open Questions

None that change the specs, the approach or the tasks.
