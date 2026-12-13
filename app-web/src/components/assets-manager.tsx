import { Eye, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import {
  deleteAsset,
  listAssets,
  uploadAsset,
  type AssetView,
  type ReferencingRecords,
} from "../api/assets.js";
import {
  createFolder,
  deleteFolder,
  listFolders,
  moveAsset,
  renameAsset,
  renameFolder,
  type FolderView,
} from "../api/folders.js";
import { ApiError } from "../api/client.js";
import { Dialog } from "./dialog.js";
import { ImageViewer } from "./image-viewer.js";

/** What choosing produces: the gateway path plus the file name the
 * editor turns into the inserted image's alt text. */
export type PickedAsset = { path: string; fileName: string };

type UploadState = { fileName: string; percent: number };

/**
 * An inline single-line edit — a folder rename, an image rename —
 * focused when it appears (the programmatic replacement of the
 * `autoFocus` attribute, S9379, which slows the first paint of
 * everything after it). Enter confirms, Escape cancels, leaving
 * cancels. The keydown stops here: an Enter reaching the record form
 * that hosts the manager submits the record (PR #15 review) —
 * `preventDefault` on the submit event cannot stop that, since the
 * keydown's own default action is the submission.
 */
function InlineEdit(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly label: string;
  readonly className: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <input
      ref={ref}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
      onBlur={props.onCancel}
      onKeyDown={(event) => {
        // An Enter that confirms an IME candidate is not a submission.
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          props.onConfirm();
        } else if (event.key === "Escape") {
          event.stopPropagation();
          props.onCancel();
        }
      }}
      aria-label={props.label}
      className={props.className}
    />
  );
}

/**
 * The new-folder control, shared by the tiles landing and the panel:
 * a button that becomes an input. Enter confirms; Escape and leaving
 * give the name up. The keydown stops here, as in InlineEdit — the
 * control lives inside the record form when the manager is a dialog.
 */
function NewFolderControl(props: {
  readonly onCreate: (name: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (creating) ref.current?.focus();
  }, [creating]);
  if (!creating) {
    return (
      <button
        type="button"
        onClick={() => setCreating(true)}
        className="flex items-center gap-1 rounded-md px-2 py-1 text-left text-sm text-accent transition-colors duration-200 hover:underline"
      >
        <Plus className="size-3.5" aria-hidden />
        {t("assets.folders.new")}
      </button>
    );
  }
  return (
    <input
      ref={ref}
      value={name}
      onChange={(event) => setName(event.target.value)}
      onBlur={() => {
        setCreating(false);
        setName("");
      }}
      onKeyDown={(event) => {
        // An Enter that confirms an IME candidate is not a submission.
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          void props.onCreate(name).then((created) => {
            if (created) {
              setName("");
              setCreating(false);
            }
          });
        } else if (event.key === "Escape") {
          event.stopPropagation();
          setCreating(false);
          setName("");
        }
      }}
      aria-label={t("assets.folders.new")}
      className="w-full rounded-md border border-border bg-background px-2 py-1 text-sm"
    />
  );
}

/** Which assets the library shows right now. */
type FolderScope =
  | { kind: "tiles" }
  | { kind: "all" }
  | { kind: "folder"; id: string; name: string }
  | { kind: "none" };

/** The folder scope as the listing filter: a folder id, "none" for the
 * uncategorized, absent for everything (S3358: no nested ternary). */
function folderFilter(scope: FolderScope): string | undefined {
  if (scope.kind === "folder") return scope.id;
  return scope.kind === "none" ? "none" : undefined;
}

/**
 * The shared manager surface (record-asset-references + asset-folders):
 * a folder-panel library — all assets / per folder / uncategorized,
 * newest first, scrollable by pages — with upload, per-asset delete and
 * move, and folder CRUD. Uploading lands the new asset at the top of
 * the current view and keeps the manager open: choosing (when the host
 * offers it) is an explicit activation that closes.
 */
export function AssetManagerBody(props: {
  readonly onPick?: (asset: PickedAsset) => void;
  /** The upload ownership of a dialog host: closing releases it before
   * the host unmounts the surface. */
  readonly alive?: RefObject<boolean>;
  /** Set while the scaled viewer is open over the grid: the dialog
   * host lets the viewer own Escape (PR #15 review). */
  readonly viewerOpen?: RefObject<boolean>;
}) {
  const { t } = useTranslation();
  // The library: null = loading, otherwise the accumulated pages.
  const [items, setItems] = useState<AssetView[] | null>(null);
  const [folders, setFolders] = useState<FolderView[] | null>(null);
  // The library's aggregate counts, beside "all assets" and
  // "uncategorized" (PR #15 review).
  const [aggregate, setAggregate] = useState<{ total: number; none: number } | null>(null);
  // The folder listing itself failed: distinct from an empty list, and
  // retryable (PR #15 review).
  const [folderLoadError, setFolderLoadError] = useState(false);
  // The manager opens on the tiles: one per folder plus the
  // uncategorized and all-assets tiles (manager ergonomics round).
  const [scope, setScope] = useState<FolderScope>({ kind: "tiles" });
  const [loadError, setLoadError] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [uploadState, setUploadState] = useState<UploadState | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [inUseRecords, setInUseRecords] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // The assets with a move in flight: their select is disabled until
  // the request settles (PR #15 review).
  const [movingIds, setMovingIds] = useState<ReadonlySet<string>>(new Set());
  const [folderError, setFolderError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Upload ownership (PR review of 2026-12-06): once the manager is
  // closed or unmounted, a still-running upload no longer touches the
  // state.
  const ownAlive = useRef(true);
  const aliveRef = props.alive ?? ownAlive;
  // StrictMode replays mount effects in development: the setup re-arms
  // the ownership so the replayed mount keeps working (PR review of
  // 2026-12-07). A real unmount leaves it false for good.
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, [aliveRef]);

  // The scaled viewer over a library image (without choosing it).
  const [viewing, setViewing] = useState<{ path: string; name: string } | null>(null);
  // Reported to the dialog host: while it is open, the viewer owns
  // Escape (PR #15 review).
  const ownViewer = useRef(false);
  const viewerRef = props.viewerOpen ?? ownViewer;
  viewerRef.current = viewing !== null;
  // The assets whose thumbnail failed to load: as in reading views, a
  // failed thumbnail keeps the image non-viewable (PR #15 review).
  const [failedThumbs, setFailedThumbs] = useState<ReadonlySet<string>>(new Set());
  // The asset rename: the id being renamed and its prefilled name.
  const [renamingAssetId, setRenamingAssetId] = useState<string | null>(null);
  const [assetNameValue, setAssetNameValue] = useState("");

  const folderParam = folderFilter(scope);

  // One page request at a time: overlapping "Load more" activations
  // could append pages out of order and break the newest-first order
  // (PR review of 2026-12-06).
  const pendingLoad = useRef(false);
  // A list response that started before the last successful deletion
  // or before the last scope change is stale: it would resurrect the
  // deleted card or show the previous scope under the new one (PR
  // review of 2026-12-07). Each of them bumps the generation.
  const listGeneration = useRef(0);
  // A first-page reload requested while a page request is in flight —
  // after a deletion or a scope change — runs once the request settles
  // (PR review of 2026-12-07).
  const refreshQueued = useRef(false);
  // The scope as of the latest render: a move or an upload completing
  // reconciles against the view now open, not the one it started from
  // (PR #15 review).
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  // A folder response that started before the last refresh is stale —
  // see refreshFolders (PR #15 review).
  const folderGeneration = useRef(0);
  // The queued refresh re-enters load from its own finally: the call
  // goes through a ref to break the initializer cycle.
  const loadRef = useRef<(targetPage: number) => Promise<void>>(async () => {});
  const load = useCallback(async (targetPage: number): Promise<void> => {
    if (pendingLoad.current) return;
    pendingLoad.current = true;
    const generation = listGeneration.current;
    try {
      const result = await listAssets(targetPage, 60, folderParam);
      if (generation !== listGeneration.current) return;
      // The page counter and the list move only once the request
      // succeeded: a failure keeps the loaded pages and the failed
      // page stays retryable (PR review of 2026-12-06).
      setItems((prev) => {
        if (targetPage === 1) return result.items;
        const known = new Set((prev ?? []).map((item) => item.id));
        return [...(prev ?? []), ...result.items.filter((item) => !known.has(item.id))];
      });
      setTotal(result.total);
      setPage(targetPage);
      setLoadError(false);
    } catch {
      // Loaded pages stay; the error surfaces without wiping them.
      setLoadError(true);
    } finally {
      pendingLoad.current = false;
      if (refreshQueued.current) {
        refreshQueued.current = false;
        void loadRef.current(1);
      }
    }
  }, [folderParam]);

  const refreshFolders = useCallback(async () => {
    // A folder response that started before the last refresh is stale:
    // a mount request settling after a creation would drop the folder
    // it created (PR #15 review).
    const generation = ++folderGeneration.current;
    try {
      const list = await listFolders();
      if (generation === folderGeneration.current) {
        setFolders(list.folders);
        setAggregate({ total: list.totalCount, none: list.uncategorizedCount });
        setFolderLoadError(false);
      }
    } catch {
      // The last known list stays: a failed refresh must not read as
      // "no folders" (PR #15 review).
      if (generation === folderGeneration.current) setFolderLoadError(true);
    }
  }, []);

  // Keep the ref pointed at the latest load (the queued refresh uses it).
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  // First page on mount, and again on every scope change: the previous
  // scope's assets make way for the loading state. A request still in
  // flight belongs to the previous scope — its response is stale, and
  // the new first page queues behind it.
  useEffect(() => {
    listGeneration.current += 1;
    setItems(null);
    if (pendingLoad.current) refreshQueued.current = true;
    else void load(1);
  }, [load]);

  useEffect(() => {
    void refreshFolders();
  }, [refreshFolders]);

  const ACCEPTED_EXTENSIONS = ".png,.jpg,.jpeg,.webp";

  /** Uploads one file into the current folder. The manager stays open:
   * the new asset lands at the top of the current view; choosing is a
   * separate, explicit activation. */
  async function handleFile(file: File): Promise<void> {
    setInUseRecords(null);
    setUploadError(null);
    setUploadState({ fileName: file.name, percent: 0 });
    const id = crypto.randomUUID();
    // The destination is the scope at upload start: the DM may have
    // switched views by the time the bytes arrive (PR #15 review).
    const destination = scopeRef.current;
    try {
      const created = await uploadAsset({
        id,
        fileName: file.name,
        file,
        folderId: destination.kind === "folder" ? destination.id : undefined,
        onProgress: (percent) => {
          if (!aliveRef.current) return;
          setUploadState((current) =>
            current === null ? current : { ...current, percent },
          );
        },
      });
      if (!aliveRef.current) return;
      const open = scopeRef.current;
      // Whether the uploaded asset belongs in the view now open.
      let belongs = open.kind === "all";
      if (!belongs && destination.kind === "folder") {
        belongs = open.kind === "folder" && open.id === destination.id;
      } else if (!belongs) {
        belongs = open.kind === "none";
      }
      if (belongs) {
        // A page response read before this upload would drop the new
        // card: pending responses are discarded and page 1 re-read,
        // while the card stays visible (PR #15 review).
        listGeneration.current += 1;
        setItems((prev) => [created, ...(prev ?? [])]);
        setTotal((value) => value + 1);
        if (pendingLoad.current) refreshQueued.current = true;
        else void loadRef.current(1);
      }
      setUploadState(null);
      void refreshFolders();
    } catch (error) {
      setUploadState(null);
      const apiError = error instanceof ApiError ? error : null;
      setUploadError(
        apiError?.code
          ? t(`errors.${apiError.code}`, { defaultValue: apiError.message })
          : t("common.error"),
      );
    }
  }

  /** Confirmed deletion; an in-use refusal names the records. */
  async function handleDelete(asset: AssetView): Promise<void> {
    if (!confirm(t("assets.manager.deleteConfirm"))) return;
    setInUseRecords(null);
    setUploadError(null);
    setDeletingId(asset.id);
    try {
      await deleteAsset(asset.id);
      listGeneration.current += 1;
      // The card leaves the local list first: even if the page-1
      // refresh fails, the deleted asset is not selectable. Offset
      // pagination without a snapshot shifts the next asset into page
      // 1, so the refresh re-reads the current order; a pending load
      // queues it instead of dropping it (PR review of 2026-12-07).
      setItems((prev) => (prev ?? []).filter((a) => a.id !== asset.id));
      setTotal((value) => Math.max(0, value - 1));
      if (pendingLoad.current) refreshQueued.current = true;
      else await loadRef.current(1);
      setDeletingId(null);
      void refreshFolders();
    } catch (error) {
      setDeletingId(null);
      if (error instanceof ApiError && error.code === "asset_in_use") {
        setInUseRecords(
          ((error.data as ReferencingRecords | undefined) ?? [])
            .map((record) => record.title)
            .join(", "),
        );
      } else {
        setUploadError(t("common.error"));
      }
    }
  }

  /** Moves an asset into the chosen folder (or uncategorized). One
   * move per asset at a time: two overlapping moves could commit in
   * one order and answer in the other, leaving the card wrong (PR #15
   * review). */
  async function handleMove(asset: AssetView, folderId: string | null): Promise<void> {
    if (movingIds.has(asset.id)) return;
    setUploadError(null);
    const startedFrom = scopeRef.current;
    setMovingIds((current) => new Set(current).add(asset.id));
    try {
      await moveAsset(asset.id, folderId);
      // Reconciled against the view now open: a scope change mid-move
      // already reloaded the new view with the moved state (PR #15
      // review).
      const current = scopeRef.current;
      if (current !== startedFrom) return;
      const inScope =
        current.kind === "all" ||
        (current.kind === "none" && folderId === null) ||
        (current.kind === "folder" && folderId === current.id);
      if (!inScope) {
        // Out of the view: like a deletion, page 1 must be re-read —
        // offset pagination shifts the unseen asset into page 1, and
        // "Load more" would never recover it (PR #15 review).
        listGeneration.current += 1;
        setItems((prev) => (prev ?? []).filter((a) => a.id !== asset.id));
        setTotal((value) => Math.max(0, value - 1));
        if (pendingLoad.current) refreshQueued.current = true;
        else void loadRef.current(1);
      } else {
        const target =
          folderId === null
            ? null
            : ((folders ?? []).find((folder) => folder.id === folderId) ?? null);
        setItems((prev) =>
          (prev ?? []).map((a) =>
            a.id === asset.id
              ? { ...a, folder: target ? { id: target.id, name: target.name } : null }
              : a,
          ),
        );
      }
      void refreshFolders();
    } catch {
      setUploadError(t("common.error"));
    } finally {
      setMovingIds((current) => {
        const next = new Set(current);
        next.delete(asset.id);
        return next;
      });
    }
  }

  /** Renames an asset: display metadata only — path and references
   * untouched (manager ergonomics round). The card takes the server's
   * canonical names: how the stored extension is kept is its decision,
   * not a local guess (PR #15 review). */
  async function handleRenameAsset(asset: AssetView): Promise<void> {
    const name = assetNameValue.trim();
    if (name === "") return;
    setUploadError(null);
    try {
      const updated = await renameAsset(asset.id, name);
      setRenamingAssetId(null);
      // Only the names come from the answer: a delayed response must
      // not restore a folder the card has since left (PR #15 review).
      setItems((prev) =>
        (prev ?? []).map((a) =>
          a.id === updated.id
            ? { ...a, fileName: updated.fileName, displayName: updated.displayName }
            : a,
        ),
      );
    } catch {
      setUploadError(t("common.error"));
    }
  }

  /** Creates a folder; answers whether it worked, so the control that
   * asked for the name knows when to give it up. */
  async function handleCreateFolder(name: string): Promise<boolean> {
    if (name.trim() === "") return false;
    setFolderError(null);
    try {
      const created = await createFolder(name);
      await refreshFolders();
      setScope({ kind: "folder", id: created.id, name: created.name });
      return true;
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      setFolderError(
        apiError?.code
          ? t(`errors.${apiError.code}`, { defaultValue: apiError.message })
          : t("common.error"),
      );
      return false;
    }
  }

  async function handleRenameFolder(id: string): Promise<void> {
    const name = renameValue.trim();
    if (name === "") return;
    setFolderError(null);
    try {
      const renamed = await renameFolder(id, name);
      setRenamingId(null);
      await refreshFolders();
      setScope((current) =>
        current.kind === "folder" && current.id === id
          ? { kind: "folder", id, name: renamed.name }
          : current,
      );
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      setFolderError(
        apiError?.code
          ? t(`errors.${apiError.code}`, { defaultValue: apiError.message })
          : t("common.error"),
      );
    }
  }

  async function handleDeleteFolder(id: string): Promise<void> {
    if (!confirm(t("assets.folders.deleteConfirm"))) return;
    setFolderError(null);
    const wasCurrent = scopeRef.current.kind === "folder" && scopeRef.current.id === id;
    try {
      await deleteFolder(id);
      await refreshFolders();
      setScope((current) =>
        current.kind === "folder" && current.id === id ? { kind: "all" } : current,
      );
      // Its assets became uncategorized: an open view must re-read page
      // 1 even though its filter did not change — the scope change above
      // already reloads the deleted folder's own view (PR #15 review).
      if (!wasCurrent) {
        listGeneration.current += 1;
        if (pendingLoad.current) refreshQueued.current = true;
        else void loadRef.current(1);
      }
    } catch {
      setFolderError(t("common.error"));
    }
  }

  const uploading = uploadState !== null;
  // The one-line status: upload progress wins, then the latest refusal
  // or in-use message (S3358: no nested ternary).
  let statusMessage: string = " ";
  if (uploadState !== null) {
    statusMessage = t("assets.manager.uploading", { percent: uploadState.percent });
  } else if (uploadError !== null) {
    statusMessage = uploadError;
  } else if (inUseRecords !== null) {
    statusMessage = t("assets.manager.inUse", { records: inUseRecords });
  }

  // The tiles landing: one tile per folder plus the uncategorized and
  // all-assets tiles; activating a tile opens its scope.
  if (scope.kind === "tiles") {
    return (
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => setScope({ kind: "all" })}
            className="flex flex-col items-start gap-1 rounded-lg border border-border bg-background p-4 text-left transition-colors duration-200 hover:bg-surface"
          >
            <span className="font-display text-lg text-ink">{t("assets.folders.all")}</span>
            <span className="text-sm text-muted">
              {aggregate !== null
                ? t("assets.folders.count", { count: aggregate.total })
                : t("assets.folders.tilesHint")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setScope({ kind: "none" })}
            className="flex flex-col items-start gap-1 rounded-lg border border-border bg-background p-4 text-left transition-colors duration-200 hover:bg-surface"
          >
            <span className="font-display text-lg text-ink">{t("assets.folders.uncategorized")}</span>
            <span className="text-sm text-muted">
              {aggregate !== null
                ? t("assets.folders.count", { count: aggregate.none })
                : t("assets.folders.tilesHint")}
            </span>
          </button>
          {(folders ?? []).map((folder) => (
            <button
              key={folder.id}
              type="button"
              onClick={() => setScope({ kind: "folder", id: folder.id, name: folder.name })}
              className="flex flex-col items-start gap-1 rounded-lg border border-border bg-background p-4 text-left transition-colors duration-200 hover:bg-surface"
            >
              <span className="font-display text-lg text-ink">{folder.name}</span>
              <span className="text-sm text-muted">
                {t("assets.folders.count", { count: folder.assetCount })}
              </span>
            </button>
          ))}
        </div>
        {folderLoadError && (
          <div className="flex items-center justify-between gap-2 px-2">
            <p className="text-xs text-radish">{t("assets.folders.loadError")}</p>
            <button
              type="button"
              onClick={() => void refreshFolders()}
              className="text-xs text-accent transition-colors duration-200 hover:underline"
            >
              {t("assets.folders.retry")}
            </button>
          </div>
        )}
        <div>
          <NewFolderControl onCreate={handleCreateFolder} />
          {folderError !== null && (
            <p className="text-xs text-radish">{folderError}</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex gap-4">
      {/* Back to the tiles when a scope is open. */}
      <button
        type="button"
        onClick={() => {
          setScope({ kind: "tiles" });
          void refreshFolders();
        }}
        className="self-start rounded-md px-1 text-sm text-accent transition-colors duration-200 hover:underline"
      >
        ← {t("assets.folders.tilesBack")}
      </button>
      <nav aria-label={t("assets.folders.panel")} className="flex w-40 shrink-0 flex-col gap-1">
        <button
          type="button"
          onClick={() => setScope({ kind: "all" })}
          aria-current={scope.kind === "all"}
          className={`rounded-md px-2 py-1 text-left text-sm transition-colors duration-200 hover:bg-surface ${scope.kind === "all" ? "bg-surface font-medium text-ink" : "text-muted"}`}
        >
          {t("assets.folders.all")}
          {aggregate !== null && <span className="text-xs"> ({aggregate.total})</span>}
        </button>
        {(folders ?? []).map((folder) =>
          renamingId === folder.id ? (
            <InlineEdit
              key={folder.id}
              value={renameValue}
              onChange={setRenameValue}
              onConfirm={() => void handleRenameFolder(folder.id)}
              onCancel={() => setRenamingId(null)}
              label={`${t("assets.folders.rename")} — ${folder.name}`}
              className="w-full rounded-md border border-border bg-background px-2 py-1 text-sm"
            />
          ) : (
            <div
              key={folder.id}
              className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1 ${scope.kind === "folder" && scope.id === folder.id ? "bg-surface" : ""}`}
            >
              <button
                type="button"
                onClick={() => setScope({ kind: "folder", id: folder.id, name: folder.name })}
                aria-current={scope.kind === "folder" && scope.id === folder.id}
                className={`min-w-0 flex-1 truncate text-left text-sm transition-colors duration-200 hover:text-ink ${scope.kind === "folder" && scope.id === folder.id ? "font-medium text-ink" : "text-muted"}`}
              >
                {folder.name}
                <span className="text-xs"> ({folder.assetCount})</span>
              </button>
              <span className="flex shrink-0 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
                <button
                  type="button"
                  aria-label={`${t("assets.folders.rename")} — ${folder.name}`}
                  onClick={() => {
                    setRenamingId(folder.id);
                    setRenameValue(folder.name);
                  }}
                  className="rounded p-0.5 text-muted transition-colors duration-200 hover:text-ink"
                >
                  <Pencil className="size-3" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={`${t("assets.folders.delete")} — ${folder.name}`}
                  onClick={() => void handleDeleteFolder(folder.id)}
                  className="rounded p-0.5 text-muted transition-colors duration-200 hover:text-radish"
                >
                  <Trash2 className="size-3" aria-hidden />
                </button>
              </span>
            </div>
          ),
        )}
        {folderLoadError && (
          <div className="flex items-center justify-between gap-2 px-2">
            <p className="text-xs text-radish">{t("assets.folders.loadError")}</p>
            <button
              type="button"
              onClick={() => void refreshFolders()}
              className="text-xs text-accent transition-colors duration-200 hover:underline"
            >
              {t("assets.folders.retry")}
            </button>
          </div>
        )}
        <NewFolderControl onCreate={handleCreateFolder} />
        {folderError !== null && (
          <p className="px-2 text-xs text-radish">{folderError}</p>
        )}
        <button
          type="button"
          onClick={() => setScope({ kind: "none" })}
          aria-current={scope.kind === "none"}
          className={`rounded-md px-2 py-1 text-left text-sm transition-colors duration-200 hover:bg-surface ${scope.kind === "none" ? "bg-surface font-medium text-ink" : "text-muted"}`}
        >
          {t("assets.folders.uncategorized")}
          {aggregate !== null && <span className="text-xs"> ({aggregate.none})</span>}
        </button>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-sm text-muted" aria-live="polite">
            {statusMessage}
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_EXTENSIONS}
            aria-label={t("assets.manager.upload")}
            className="hidden"
            onChange={(event) => {
              const picked = event.target.files?.[0];
              event.target.value = "";
              if (picked) void handleFile(picked);
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="flex shrink-0 items-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-sm text-background transition-opacity duration-200 hover:opacity-90 disabled:opacity-60"
          >
            <Upload className="size-4" aria-hidden />
            {t("assets.manager.upload")}
          </button>
        </div>
        {items === null && !loadError && (
          <p className="text-sm text-muted">{t("common.loading")}</p>
        )}
        {loadError && (
          <p className="text-sm text-radish">{t("assets.manager.loadError")}</p>
        )}
        {items !== null && items.length === 0 && !loadError && (
          <p className="text-sm text-muted">{t("assets.manager.empty")}</p>
        )}
        {items !== null && items.length > 0 && (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {items.map((asset) => (
              <li
                key={asset.id}
                className="relative flex flex-col gap-1 rounded-md border border-border bg-background p-2"
              >
                <button
                  type="button"
                  disabled={props.onPick === undefined}
                  onClick={() => props.onPick?.({ path: asset.path, fileName: asset.fileName })}
                  title={asset.displayName}
                  aria-label={asset.displayName}
                  className="overflow-hidden rounded-md border border-border bg-surface transition-transform duration-200 hover:scale-[1.02] disabled:hover:scale-100"
                >
                  <img
                    src={asset.thumbnailPath}
                    alt=""
                    loading="lazy"
                    aria-hidden
                    onError={() =>
                      setFailedThumbs((current) => new Set(current).add(asset.id))
                    }
                    className="aspect-[4/3] w-full object-cover"
                  />
                </button>
                {renamingAssetId === asset.id ? (
                  <InlineEdit
                    value={assetNameValue}
                    onChange={setAssetNameValue}
                    onConfirm={() => void handleRenameAsset(asset)}
                    onCancel={() => setRenamingAssetId(null)}
                    label={`${t("assets.manager.rename")} — ${asset.displayName}`}
                    className="w-full rounded-md border border-border bg-surface px-1 py-0.5 text-sm"
                  />
                ) : (
                  <p className="truncate text-sm text-ink">{asset.displayName}</p>
                )}
                <p className="text-xs text-muted">
                  {t("assets.manager.dimensions", { width: asset.width, height: asset.height })}
                  {" · "}
                  <span>{t("assets.manager.references", { count: asset.referenceCount })}</span>
                </p>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={failedThumbs.has(asset.id)}
                    onClick={() => setViewing({ path: asset.path, name: asset.displayName })}
                    aria-label={`${t("assets.manager.view")} — ${asset.displayName}`}
                    title={t("assets.manager.view")}
                    className="rounded-md p-1 text-muted transition-colors duration-200 hover:bg-surface hover:text-ink disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted"
                  >
                    <Eye className="size-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingAssetId(asset.id);
                      setAssetNameValue(asset.displayName);
                    }}
                    aria-label={`${t("assets.manager.rename")} — ${asset.displayName}`}
                    title={t("assets.manager.rename")}
                    className="rounded-md p-1 text-muted transition-colors duration-200 hover:bg-surface hover:text-ink"
                  >
                    <Pencil className="size-4" aria-hidden />
                  </button>
                </div>
                <select
                  value={asset.folder?.id ?? ""}
                  disabled={movingIds.has(asset.id)}
                  onChange={(event) =>
                    void handleMove(asset, event.target.value === "" ? null : event.target.value)
                  }
                  aria-label={`${t("assets.folders.moveTo")} — ${asset.displayName}`}
                  className="w-full rounded-md border border-border bg-surface px-1 py-0.5 text-xs text-ink"
                >
                  <option value="">{t("assets.folders.uncategorized")}</option>
                  {(folders ?? []).map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleDelete(asset)}
                  aria-label={`${t("assets.manager.delete")} — ${asset.displayName}`}
                  className="self-start rounded-md p-1.5 text-muted transition-colors duration-200 hover:bg-surface hover:text-radish"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
                {deletingId === asset.id && (
                  <span className="absolute right-1 top-1 rounded-md bg-background px-1.5 py-0.5 text-xs text-muted">
                    {t("common.loading")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {items !== null && items.length < total && (
          <button
            type="button"
            // The committed page advances inside load() once the
            // request succeeded — a retry asks for the same page.
            onClick={() => void load(page + 1)}
            className="self-center rounded-md border border-border px-3 py-1.5 text-sm text-ink transition-colors duration-200 hover:bg-surface"
          >
            {t("assets.manager.loadMore")}
          </button>
        )}
        {viewing !== null && (
          <ImageViewer
            src={viewing.path}
            alt={viewing.name}
            onClose={() => setViewing(null)}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The manager as a dialog, hosted by the record form and the editor:
 * the same surface with the choosing action. Choosing (an explicit
 * activation of a thumbnail) resolves the pick and closes; uploading
 * never does.
 */
export function AssetManager(props: {
  readonly onPick: (asset: PickedAsset) => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  // Upload ownership (PR review of 2026-12-06): the dialog releases it
  // as soon as it closes, before the host unmounts the surface.
  const aliveRef = useRef(true);
  // While the viewer is open over the grid, it owns Escape: the first
  // press closes the viewer, the second the manager (PR #15 review).
  const viewerOpen = useRef(false);
  const close = useCallback(() => {
    aliveRef.current = false;
    props.onClose();
  }, [props]);
  return (
    <Dialog title={t("assets.manager.title")} onClose={close} wide suspendEscape={viewerOpen}>
      <div className="max-h-[70vh] overflow-y-auto">
        <AssetManagerBody
          alive={aliveRef}
          viewerOpen={viewerOpen}
          onPick={(picked) => {
            props.onPick(picked);
            props.onClose();
          }}
        />
      </div>
    </Dialog>
  );
}

