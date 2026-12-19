import { describe, expect, it } from "vitest";
import { formatDate } from "./format.js";

const CREATED = "2026-12-18T10:00:00.000Z";

describe("formatDate", () => {
  it("formats a medium date in the active UI language", () => {
    const expected = (language: string) =>
      new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(
        new Date(CREATED),
      );
    expect(formatDate(CREATED, "en")).toBe(expected("en"));
    expect(formatDate(CREATED, "fr")).toBe(expected("fr"));
    // The two languages do not read the same: the locale is honoured,
    // not merely accepted.
    expect(formatDate(CREATED, "fr")).not.toBe(formatDate(CREATED, "en"));
  });

  it("falls back to English before the account's language is known", () => {
    // i18n.language is undefined until i18next initializes.
    expect(formatDate(CREATED, undefined)).toBe(formatDate(CREATED, "en"));
  });
});
