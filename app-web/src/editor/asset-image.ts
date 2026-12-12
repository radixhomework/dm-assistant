import Image from "@tiptap/extension-image";
import i18n from "../i18n/index.js";

/** An asset path: the gateway form of one stored image. */
const ASSET_PATH = /^\/api\/assets\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The reading-view event an asset image dispatches on activation: the
 * detail carries the original path and the alt text for the viewer. */
export const ASSET_IMAGE_OPEN = "asset-image-open";

/**
 * The image node view (record-asset-references capability): an asset
 * image displays its thumbnail and, in reading view, activates the
 * scaled viewer with the original path. A thumbnail that fails to load
 * leaves the alternative text only and goes inert. A destination that
 * is not an asset path (legacy external URLs of the pre-gateway
 * records) renders as a plain image, as before.
 */
export const AssetImage = Image.extend({
  addNodeView() {
    return ({ node, editor }) => {
      const src = String(node.attrs.src ?? "");
      const alt = String(node.attrs.alt ?? "");
      const isAsset = ASSET_PATH.test(src);

      const dom = document.createElement("span");
      const img = document.createElement("img");
      img.alt = alt;
      img.draggable = false;

      if (isAsset) {
        dom.className = "asset-image";
        img.src = `${src}/thumbnail`;
        dom.style.display = "inline-block";
        dom.style.cursor = "pointer";
        dom.setAttribute("role", "button");
        // An empty alt (valid Markdown) still names the control and
        // the viewer (PR review of 2026-12-06).
        const name = alt !== "" ? alt : i18n.t("assets.viewer.image");
        dom.setAttribute("aria-label", name);
        dom.tabIndex = 0;
        let failed = false;
        img.onerror = () => {
          // Thumbnail unavailable: the alternative text only — the
          // activation listener goes with the button semantics, so the
          // fallback is truly inert (PR review of 2026-12-06).
          failed = true;
          dom.textContent = name;
          dom.removeAttribute("role");
          dom.removeAttribute("tabindex");
          dom.style.cursor = "default";
          dom.removeEventListener("click", activate);
          dom.removeEventListener("keydown", onKey);
        };
        const activate = () => {
          if (failed) return;
          if (editor.isEditable) return; // edit mode: clicks select the node
          dom.dispatchEvent(
            new CustomEvent(ASSET_IMAGE_OPEN, {
              bubbles: true,
              detail: { src, alt: name },
            }),
          );
        };
        const onKey = (event: KeyboardEvent) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
          }
        };
        dom.addEventListener("click", activate);
        dom.addEventListener("keydown", onKey);
      } else {
        img.src = src;
      }

      dom.appendChild(img);
      return { dom };
    };
  },
});
