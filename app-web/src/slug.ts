import { useState } from "react";
import { withSlugPrefix } from "@dm/schemas";

/**
 * Deterministic slug from a title: Unicode diacritics folded to ASCII,
 * lowercased, non-alphanumeric runs collapsed to hyphens. Matches the
 * server-side slug rule `^[a-z0-9-]+$`.
 */
export function slugify(title: string): string {
  const collapsed = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
  const start = collapsed.startsWith("-") ? 1 : 0;
  const end = collapsed.endsWith("-") ? collapsed.length - 1 : collapsed.length;
  return start >= end ? "" : collapsed.slice(start, end);
}

/**
 * Create-form slug pairing: the slug pre-fills from the title as it is
 * typed; a manual slug edit pauses auto-fill, and editing the slug back to
 * the title-derived form (or a title change while unedited) resumes it.
 *
 * `type` is the record type being created: a campaign, a chapter or a
 * scene derives a slug carrying its type prefix (the server guarantees
 * the same rule), every other type the bare form.
 */
export function useSlugAutoFill(type?: string) {
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);

  // Read at call time, never stored: a form that switches the type it
  // creates (chapter, then scene) derives from the type of the moment.
  const derive = (value: string) => withSlugPrefix(type ?? "", slugify(value));

  return {
    title,
    slug,
    reset: () => {
      setTitle("");
      setSlug("");
      setSlugEdited(false);
    },
    onTitleChange: (value: string) => {
      setTitle(value);
      if (!slugEdited) setSlug(derive(value));
    },
    onSlugChange: (value: string) => {
      setSlugEdited(value !== derive(title));
      setSlug(value);
    },
  };
}
