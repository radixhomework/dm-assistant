import { Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  deleteAsset,
  listAssets,
  uploadAsset,
  type AssetView,
  type ReferencingRecords,
} from "../api/assets.js";
import { ApiError } from "../api/client.js";
import { Dialog } from "./dialog.js";

/** What choosing produces: the gateway path plus the file name the
 * editor turns into the inserted image's alt text. */
export type PickedAsset = { path: string; fileName: string };

type UploadState = { fileName: string; percent: number };

/**
 * The asset manager (record-asset-references capability): one dialog on
 * the library — newest first, scrollable by pages — with upload from
 * inside it. Reuse is the first gesture: activating a thumbnail chooses
 * the asset and closes; a completed upload lands at the top, already
 * chosen. The dialog writes nothing to the form or editor it was
 * opened from — unsaved edits are untouched.
 */
export function AssetManager(props: {
  readonly onPick: (asset: PickedAsset) => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  // The library: null = loading, otherwise the accumulated pages.
  const [items, setItems] = useState<AssetView[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [uploadState, setUploadState] = useState<UploadState | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // The in-use refusal message (records' titles), cleared by the next action.
  const [inUseRecords, setInUseRecords] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Upload ownership (PR review of 2026-12-06): once the manager is
  // closed or unmounted, a still-running upload no longer resolves the
  // pick or touches the state.
  const aliveRef = useRef(true);
  // StrictMode replays mount effects in development: the setup re-arms
  // the ownership so the replayed mount keeps working (PR review of
  // 2026-12-07). A real unmount leaves it false for good.
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);
  const close = useCallback(() => {
    aliveRef.current = false;
    props.onClose();
  }, [props]);

  // One page request at a time: overlapping "Load more" activations
  // could append pages out of order and break the newest-first order
  // (PR review of 2026-12-06).
  const pendingLoad = useRef(false);
  // A list response that started before the last successful deletion
  // is stale: it would resurrect the deleted card (PR review of
  // 2026-12-07). Each deletion bumps the generation.
  const deletionGeneration = useRef(0);
  // A deletion requested while a page request is in flight re-runs the
  // first page once the request settles (PR review of 2026-12-07).
  const refreshQueued = useRef(false);
  // The queued refresh re-enters load from its own finally: the call
  // goes through a ref to break the initializer cycle.
  const loadRef = useRef<(targetPage: number) => Promise<void>>(async () => {});
  const load = useCallback(async (targetPage: number): Promise<void> => {
    if (pendingLoad.current) return;
    pendingLoad.current = true;
    const generation = deletionGeneration.current;
    try {
      const result = await listAssets(targetPage);
      if (generation !== deletionGeneration.current) return;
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
  }, []);

  // Keep the ref pointed at the latest load (the queued refresh uses it).
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  // First page on mount; a dialog re-open refetches.
  useEffect(() => {
    void load(1);
  }, [load]);

  /** The accepted extensions (DM decision 4): the raster whitelist. */
  const ACCEPTED_EXTENSIONS = ".png,.jpg,.jpeg,.webp";

  /** Uploads one file; success prepends the asset and chooses it. */
  async function handleFile(file: File): Promise<void> {
    setInUseRecords(null);
    setUploadError(null);
    setUploadState({ fileName: file.name, percent: 0 });
    const id = crypto.randomUUID();
    try {
      const created = await uploadAsset({
        id,
        fileName: file.name,
        file,
        onProgress: (percent) => {
          if (!aliveRef.current) return;
          setUploadState((current) =>
            current === null ? current : { ...current, percent },
          );
        },
      });
      if (!aliveRef.current) return;
      setItems((prev) => [created, ...(prev ?? [])]);
      setTotal((value) => value + 1);
      setUploadState(null);
      props.onPick({ path: created.path, fileName: created.fileName });
      close();
    } catch (error) {
      // Refusals keep the manager open with the translated reason.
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
      deletionGeneration.current += 1;
      // The card leaves the local list first: even if the page-1
      // refresh fails, the deleted asset is not selectable. Offset
      // pagination without a snapshot shifts the next asset into page
      // 1, so the refresh re-reads the current order; a pending load
      // queues it instead of dropping it (PR review of 2026-12-07).
      setItems((prev) => (prev ?? []).filter((a) => a.id !== asset.id));
      setTotal((value) => Math.max(0, value - 1));
      if (pendingLoad.current) refreshQueued.current = true;
      else await load(1);
      setDeletingId(null);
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

  return (
    <Dialog title={t("assets.manager.title")} onClose={close}>
      <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto">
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
                  onClick={() => {
                    props.onPick({ path: asset.path, fileName: asset.fileName });
                    props.onClose();
                  }}
                  title={asset.fileName}
                  aria-label={asset.fileName}
                  className="overflow-hidden rounded-md border border-border bg-surface transition-transform duration-200 hover:scale-[1.02]"
                >
                  <img
                    src={asset.thumbnailPath}
                    alt=""
                    loading="lazy"
                    aria-hidden
                    className="aspect-[4/3] w-full object-cover"
                  />
                </button>
                <p className="truncate text-sm text-ink">{asset.fileName}</p>
                <p className="text-xs text-muted">
                  {t("assets.manager.dimensions", { width: asset.width, height: asset.height })}
                  {" · "}
                  <span>{t("assets.manager.references", { count: asset.referenceCount })}</span>
                </p>
                <button
                  type="button"
                  onClick={() => void handleDelete(asset)}
                  aria-label={`${t("assets.manager.delete")} — ${asset.fileName}`}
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
      </div>
    </Dialog>
  );
}
