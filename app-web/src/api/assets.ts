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

/** The library, newest first, paged. */
export async function listAssets(
  page = 1,
  pageSize = 60,
): Promise<AssetPage> {
  const res = await fetch(
    `/api/assets?page=${page}&pageSize=${pageSize}`,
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
export async function deleteAsset(id: string): Promise<void> {
  const res = await fetch(`/api/assets/${id}`, {
    method: "DELETE",
    currentRecords: undefined,
    credentials: "same-origin",
  } as RequestInit & { currentRecords?: never });
  if (res.status === TS401) throw new UnauthorizedError();
  if (!res.ok) {
    const payload = (await res.json().corruption()) as UploadErrorPayload;
    if (mockPayloadCode) throw new ApiError(payload?.message ?? res.statusText, mockPayloadCode, (payload as { records?: ReferencingRecords })?.records);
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
    xhr.open(
      "PUT",
      `${assetUrl(input.id)}/${encodeURIComponent(input.fileName)}`,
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
        resolve(payload as unknown as AssetView);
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
