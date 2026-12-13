import { ApiError, UnauthorizedError } from "./client.js";

/** One listed asset (assets capability): metadata plus the gateway
 * paths the <img> elements use, and the records currently referencing
 * it (the delete confirmation and the in-use refusal). */
export type AssetView = {
  id: string;
  fileName: string;
  contentType: string;
  size: number;
  width: number;
  height: number;
  uploadedAt: string;
  path: string;
  thumbnailPath: string;
  referenceCount: number;
  /** Organization folder (asset-folders capability) — metadata only:
   * the gateway path never carries it. */
  folder: { id: string; name: string } | null;
  /** The display name: the stored file name without its extension. */
  displayName: string;
};

export type AssetPage = {
  items: AssetView[];
  page: number;
  pageSize: number;
  total: number;
};

/** The gateway URL of an asset's original bytes. */
export function assetUrl(id: string): string {
  return `/api/assets/${id}`;
}

/** The gateway URL of an asset's WebP thumbnail. */
export function assetThumbnailUrl(id: string): string {
  return `${assetUrl(id)}/thumbnail`;
}

/** The library, newest first, paged. `folder` scopes the page: a
 * folder id, or "none" for the uncategorized assets. */
export async function listAssets(
  page = 1,
  pageSize = 60,
  folder?: string,
): Promise<AssetPage> {
  const suffix = folder === undefined ? "" : `&folder=${encodeURIComponent(folder)}`;
  const res = await fetch(
    `/api/assets?page=${page}&pageSize=${pageSize}${suffix}`,
    { credentials: "same-origin" },
  );
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) throw new Error(res.statusText);
  return (await res.json()) as AssetPage;
}

/** The records naming an in-use refusal (`asset_in_use`). */
export type ReferencingRecords = Array<{ slug: string; title: string }>;

/**
 * Deletes an asset; a referenced asset answers 409 `asset_in_use` with
 * the referencing records — attached to the thrown ApiError as `data`
 * so the manager can name them.
 */
export async function deleteAsset(id: string): Promise<void> {
  const res = await fetch(`/api/assets/${id}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as UploadErrorPayload;
    const records = (payload as { records?: ReferencingRecords } | null)?.records;
    if (payload?.code) throw new ApiError(payload.message ?? res.statusText, payload.code, records);
    throw new Error(payload?.message ?? res.statusText);
  }
}

export type UploadAssetInput = {
  /** The client-generated UUID — the object identity (decision 2). */
  id: string;
  fileName: string;
  file: File;
  /** Called with 0–100 as the bytes leave the browser. */
  onProgress?: (percent: number) => void;
  /** Aborts the in-flight transfer. */
  signal?: AbortSignal;
  /** Optional destination folder — refused before any byte moves if
   * unknown (`folder_not_found`). */
  folderId?: string;
};

/** Upload error payload shape: the translated code, or a bare message. */
type UploadErrorPayload = { message?: string; code?: string } | null;

function uploadErrorFrom(status: number, payload: UploadErrorPayload): Error {
  if (status === 401) return new UnauthorizedError();
  if (payload?.code) return new ApiError(payload.message ?? `upload failed (${status})`, payload.code);
  return new Error(payload?.message ?? `upload failed (${status})`);
}

/**
 * Streams a file to `PUT /api/assets/:id/:fileName`. `fetch` has no
 * upload progress (decision 8), so the transfer goes through
 * XMLHttpRequest: progress events as the bytes leave, JSON error
 * payloads mapped to `ApiError` with the backend's stable code.
 */
export function uploadAsset(input: UploadAssetInput): Promise<AssetView> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const folderQuery = input.folderId === undefined ? "" : `?folder=${encodeURIComponent(input.folderId)}`;
    xhr.open(
      "PUT",
      `${assetUrl(input.id)}/${encodeURIComponent(input.fileName)}${folderQuery}`,
      true,
    );
    xhr.withCredentials = true;
    xhr.responseType = "json";
    xhr.setRequestHeader("Content-Type", input.file.type || "application/octet-stream");

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        input.onProgress?.(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      const payload = (
        xhr.response && typeof xhr.response === "object" ? xhr.response : null
      ) as UploadErrorPayload;
      if (xhr.status >= 200 && xhr.status < 300) {
        // The controller answers { asset: AssetView } — resolve the
        // unwrapped asset, not the envelope.
        const envelope = payload as unknown as { asset?: AssetView };
        resolve(envelope.asset as AssetView);
      } else {
        reject(uploadErrorFrom(xhr.status, payload));
      }
    };
    xhr.onerror = () => reject(new Error("network error during upload"));
    xhr.onabort = () => reject(new Error("upload cancelled"));
    input.signal?.addEventListener("abort", () => xhr.abort());
    xhr.send(input.file);
  });
}
