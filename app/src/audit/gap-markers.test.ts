import { describe, expect, it } from "vitest";
import { detectGapMarkers } from "./gap-markers.js";

describe("detectGapMarkers", () => {
  it("detects an annotated marker and extracts its note", () => {
    expect(
      detectGapMarkers({
        public_description: "Fondée il y a longtemps. [TO BE SPECIFIED: founding date]",
      }),
    ).toEqual([{ fieldKey: "public_description", note: "founding date" }]);
  });

  it("reads the editor's escaped-bracket serialization cleanly", () => {
    // TipTap's markdown serializer escapes the brackets: the stored
    // value carries \[ and \], the note must not carry the closer.
    expect(
      detectGapMarkers({
        public_description: "Fondée il y a longtemps. \\[TO BE SPECIFIED: founding date\\]",
      }),
    ).toEqual([{ fieldKey: "public_description", note: "founding date" }]);
    expect(
      detectGapMarkers({ pitch: "\\[TO BE SPECIFIED\\]" }),
    ).toEqual([{ fieldKey: "pitch", note: "" }]);
  });

  it("detects a bare marker with no note", () => {
    expect(
      detectGapMarkers({ dm_summary: "[TO BE SPECIFIED]" }),
    ).toEqual([{ fieldKey: "dm_summary", note: "" }]);
  });

  it("reads the era of a calendar date, the short text nested in a date", () => {
    expect(
      detectGapMarkers({ start: { era: "[TO BE SPECIFIED: the era's name]", year: 342 } }),
    ).toEqual([{ fieldKey: "start.era", note: "the era's name" }]);
  });

  it("rejects marker-like bracketed text", () => {
    expect(
      detectGapMarkers({
        public_description:
          "A [TO BE SPECIFIEDX] typo, a [see SPECIFIED rules] note, and a lowercase [to be specified] variant.",
      }),
    ).toEqual([]);
  });

  it("scans only registry text fields, never other values", () => {
    expect(
      detectGapMarkers({
        place_type: "[TO BE SPECIFIED: an enum value is not prose]",
        population: "[TO BE SPECIFIED]",
        statistics: { ac: "[TO BE SPECIFIED]" },
      }),
    ).toEqual([]);
  });

  it("reports every occurrence, several fields included", () => {
    const markers = detectGapMarkers({
      public_description: "[TO BE SPECIFIED: a] then [TO BE SPECIFIED] then [TO BE SPECIFIED: b]",
      dm_summary: "[TO BE SPECIFIED: c]",
    });
    expect(markers).toEqual([
      { fieldKey: "public_description", note: "a" },
      { fieldKey: "public_description", note: "" },
      { fieldKey: "public_description", note: "b" },
      { fieldKey: "dm_summary", note: "c" },
    ]);
  });

  it("answers an empty list for empty or missing fields", () => {
    expect(detectGapMarkers(null)).toEqual([]);
    expect(detectGapMarkers({})).toEqual([]);
    expect(detectGapMarkers({ pitch: "" })).toEqual([]);
  });
});
