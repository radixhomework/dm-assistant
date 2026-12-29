import { describe, expect, it } from "vitest";
import { formatBytes, formatDate } from "./format.js";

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

describe("formatBytes", () => {
  it("localizes the decimal separator and unit", () => {
    expect(formatBytes(1024 ** 2, "fr")).toBe("1,0\u00a0Mo");
  });

  it("picks the shortest readable unit, in binary steps", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(38924)).toBe("38 KB");
    expect(formatBytes(1024 * 1024)).toBe("1.0 MB");
    expect(formatBytes(12 * 1024 * 1024 + 250 * 1024)).toBe("12.2 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3.0 GB");
  });
});
