import { ApiError, UnauthorizedError } from "./client.js";
import type { AssetView } from "./assets.js";

/** One organization folder with its asset count. */
export type FolderView = {
  id: string;
  name: string;
  assetCount: number;
};

/** The listing of the folders: the folders themselves, plus the two
 * aggregate counts the manager shows beside "all assets" and
 * "uncategorized". */
export type FolderList = {
  folders: FolderView[];
  uncategorizedCount: number;
  totalCount: number;
};

/** The folder list, name-sorted, with per-folder asset counts. */
export async function listFolders(): Promise<FolderList> {
  const res = await fetch("/api/folders", { credentials: "same-origin" });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) throw new Error(res.statusText);
  return (await res.json()) as FolderList;
}

/** Error payload shape: the translated code, or a bare message. */
type ErrorPayload = { message?: string; code?: string } | null;

async function folderError(res: Response): Promise<Error> {
  if (res.status === 401) return new UnauthorizedError();
  const payload = (await res.json().catch(() => null)) as ErrorPayload;
  if (payload?.code) return new ApiError(payload.message ?? res.statusText, payload.code);
  return new Error(payload?.message ?? res.statusText);
}

/** Creates a folder (trimmed, unique case-insensitively). */
export async function createFolder(name: string): Promise<FolderView> {
  const res = await fetch("/api/folders", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw await folderError(res);
  return (await res.json()).folder as FolderView;
}

/** Renames a folder. */
export async function renameFolder(id: string, name: string): Promise<FolderView> {
  const res = await fetch(`/api/folders/${id}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw await folderError(res);
  return (await res.json()).folder as FolderView;
}

/** Deletes a folder; its assets return to uncategorized. The answer
 * carries how many moved. */
export async function deleteFolder(id: string): Promise<{ moved: number }> {
  const res = await fetch(`/api/folders/${id}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!res.ok) throw await folderError(res);
  return (await res.json()) as { moved: number };
}

/** Moves an asset into a folder, or to uncategorized with null. */
export async function moveAsset(id: string, folderId: string | null): Promise<void> {
  const res = await fetch(`/api/assets/${id}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folderId }),
  });
  if (!res.ok) throw await folderError(res);
}

/** Renames an asset (display name; the stored extension is kept
 * server-side, the path never changes) and answers the updated asset:
 * the card takes the server's canonical names, not a local guess. */
export async function renameAsset(id: string, name: string): Promise<AssetView> {
  const res = await fetch(`/api/assets/${id}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName: name }),
  });
  if (!res.ok) throw await folderError(res);
  return (await res.json()).asset as AssetView;
}
