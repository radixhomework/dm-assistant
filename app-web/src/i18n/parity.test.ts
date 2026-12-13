import { describe, expect, it } from "vitest";
import { errorCodes } from "@dm/schemas";
import en from "./en.json";
import fr from "./fr.json";

function flatten(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([key, value]) =>
    typeof value === "object" && value !== null
      ? flatten(value as Record<string, unknown>, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

// Every label must exist in BOTH languages (AGENTS.md §4): a key present
// in one catalog and missing in the other fails the build.
describe("i18n catalog parity", () => {
  it("fr and en expose identical key sets", () => {
    expect(flatten(fr).sort()).toEqual(flatten(en).sort());
  });

  // The backend answers a refusal with a stable code, never a message:
  // the catalog entry is the only text the DM ever reads. Parity alone
  // would let a code missing from BOTH catalogs through.
  it("translates every stable error code in both languages", () => {
    const catalogs = {
      en: en.errors as Record<string, string>,
      fr: fr.errors as Record<string, string>,
    };
    for (const code of errorCodes) {
      for (const [lang, catalog] of Object.entries(catalogs)) {
        expect(catalog[code]?.trim(), `${lang} errors.${code}`).toBeTruthy();
      }
    }
  });
});
