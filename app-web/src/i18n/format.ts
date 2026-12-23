/**
 * An ISO date as a medium date ("Dec 18, 2026"; "18 déc. 2026") in the
 * active UI language — the one date format of the interface. Every view
 * that shows a date goes through it, so the language follows the
 * account's choice and the format never diverges between pages.
 */
export function formatDate(iso: string, language: string | undefined): string {
  return new Intl.DateTimeFormat(language || "en", { dateStyle: "medium" }).format(
    new Date(iso),
  );
}
