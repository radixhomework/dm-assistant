import { Image as ImageIcon, Maximize2, Minimize2, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * The scaled viewer (record-asset-references capability): the original
 * bytes of one asset, scaled to fit the viewport, with a natural-size
 * toggle, a close action, Escape and a backdrop click. Focus moves to
 * the close button on open and returns to the previously focused
 * element on close. A loading state covers the transfer; the image
 * fades in once decoded.
 */
export function ImageViewer(props: {
  readonly src: string;
  readonly alt: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Focus the close button (the dialog's primary action); restore the
  // trigger's focus on close.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    return () => previous?.focus();
  }, []);

  // Escape closes from anywhere, like the shared Dialog.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [props.onClose]);

  // Tab cycles between the viewer's controls (toggle, close), wrapping
  // at the boundaries — the same pattern as the shared Dialog, so
  // keyboard users reach every control (PR review of 2026-12-06).
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key !== "Tab") return;
    const focusables = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [],
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    const atPanel = active === panelRef.current;
    if (event.shiftKey && (active === first || atPanel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || atPanel)) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="image-viewer-overlay fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-4 md:p-8">
      {/* The backdrop is a real button: a native, keyboard-reachable way
       * to close (click only — it stays out of the Tab cycle). */}
      <button
        type="button"
        aria-label={t("assets.viewer.backdrop")}
        tabIndex={-1}
        onClick={props.onClose}
        className="absolute inset-0 cursor-default bg-black/80"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={
          natural
            ? "relative z-10 flex max-h-full max-w-full flex-col gap-3 overflow-auto rounded-lg focus:outline-none"
            : "relative z-10 flex max-h-full max-w-full flex-col gap-3 rounded-lg focus:outline-none"
        }
      >
        <div className="flex items-center justify-between gap-4">
          <h2
            id={titleId}
            className="min-w-0 truncate font-display text-lg font-semibold text-white"
          >
            {props.alt}
          </h2>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              aria-pressed={natural}
              onClick={() => setNatural((value) => !value)}
              className="flex items-center gap-1.5 rounded-md border border-white/25 bg-black/40 px-2.5 py-1.5 text-sm text-white transition-colors duration-200 hover:bg-white/15"
            >
              {natural ? (
                <>
                  <Minimize2 className="size-4" aria-hidden />
                  {t("assets.viewer.fit")}
                </>
              ) : (
                <>
                  <Maximize2 className="size-4" aria-hidden />
                  {t("assets.viewer.natural")}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={props.onClose}
              aria-label={t("common.close")}
              className="rounded-md border border-white/25 bg-black/40 p-1.5 text-white transition-colors duration-200 hover:bg-white/15"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        </div>
        <div
          className={
            natural
              ? "flex min-h-0 justify-start"
              : "flex min-h-0 flex-1 items-center justify-center"
          }
        >
          {failed ? (
            <div className="flex flex-col items-center gap-2 rounded-md border border-white/25 bg-black/40 px-4 py-3 text-white">
              <p className="text-sm">{t("assets.viewer.loadError")}</p>
              <button
                type="button"
                onClick={() => {
                  setFailed(false);
                  setAttempt((value) => value + 1);
                }}
                className="rounded-md border border-white/25 px-2.5 py-1.5 text-sm transition-colors duration-200 hover:bg-white/15"
              >
                {t("common.retry")}
              </button>
            </div>
          ) : (
            !loaded && (
              <div
                aria-hidden
                className="absolute flex flex-col items-center gap-2 text-white/70"
              >
                <ImageIcon className="size-8 animate-pulse" />
              </div>
            )
          )}
          {!failed && (
          <img
            key={attempt}
            src={props.src}
            alt={props.alt}
            onLoad={() => setLoaded(true)}
            onError={() => {
              setLoaded(false);
              setFailed(true);
            }}
            aria-busy={!loaded}
            className={
              natural
                ? `max-w-none transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`
                : `max-h-[82vh] max-w-full rounded-md object-contain transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`
            }
          />
          )}
        </div>
      </div>
    </div>
  );
}
