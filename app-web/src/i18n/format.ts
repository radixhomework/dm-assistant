import i18n from "./index.js";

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

const BYTE_UNITS = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;

/**
 * A byte count in the unit that reads shortest ("38 KB", "1.2 MB"), in
 * binary steps: one formatter for every size the interface shows, so two
 * views never disagree on what a size looks like.
 */
export function formatBytes(bytes: number, language = "en"): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (unit < BYTE_UNITS.length - 1 && value >= 1024) {
    value /= 1024;
    unit += 1;
  }
  // Bytes and kilobytes round whole: a dump's last byte is noise.
  const decimals = unit <= 1 ? 0 : 1;
  const text = new Intl.NumberFormat(language, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return i18n.t(`common.byteSize.${BYTE_UNITS[unit]!}`, { lng: language, value: text });
}
