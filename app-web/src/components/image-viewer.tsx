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

  return (
    <div
      className="image-viewer-overlay fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 p-4 md:p-8"
      onKeyDown={(event) => {
        // Tab wraps between the two toolbar controls: the overlay is
        // the trap (nothing behind it is reachable while open).
        if (event.key === "Tab") event.preventDefault();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={
          natural
            ? "flex max-h-full max-w-full flex-col gap-3 overflow-auto rounded-lg focus:outline-none"
            : "flex max-h-full max-w-full flex-col gap-3 rounded-lg focus:outline-none"
        }
        onClick={(event) => {
          // Clicks landing on the panel's empty corners close too —
          // only the image itself and the toolbar swallow them.
          if (event.target === event.currentTarget) props.onClose();
        }}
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
          {!loaded && (
            <div
              aria-hidden
              className="absolute flex flex-col items-center gap-2 text-white/70"
            >
              <ImageIcon className="size-8 animate-pulse" />
            </div>
          )}
          <img
            src={props.src}
            alt={props.alt}
            onLoad={() => setLoaded(true)}
            aria-busy={!loaded}
            className={
              natural
                ? `max-w-none transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`
                : `max-h-[82vh] max-w-full rounded-md object-contain transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`
            }
          />
        </div>
      </div>
    </div>
  );
}
