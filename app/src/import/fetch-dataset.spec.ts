import { describe, expect, it } from "vitest";
import { extractElements } from "./fetch-dataset.js";

/**
 * The endpoint-URL origin is dormant (2026-11-29, DM decision): its
 * guarded fetch — and the network tests covering it — are preserved
 * commented in fetch-dataset.ts (commit "Pin the dataset fetch to the
 * validated address"). The revival change restores both. The payload
 * extraction stays active for the file origin and keeps its tests.
 */
describe("extractElements (file-origin payload)", () => {
  it("reads the results of an Open5e envelope", () => {
    const payload = {
      count: 2,
      next: "https://api.open5e.com/v2/conditions/?page=2",
      previous: null,
      results: [{ key: "a", name: "A", desc: "one" }, { key: "b", name: "B", desc: "two" }],
    };
    expect(extractElements(payload)).toEqual([
      { key: "a", name: "A", desc: "one" },
      { key: "b", name: "B", desc: "two" },
    ]);
  });

  it("accepts a bare array payload", () => {
    expect(extractElements([{ key: "a", name: "A", desc: "x" }])).toEqual([
      { key: "a", name: "A", desc: "x" },
    ]);
  });

  it("refuses a payload that is neither an array nor an envelope", () => {
    expect(() => extractElements({ unexpected: true })).toThrow(
      /neither a bare array nor an Open5e envelope/,
    );
  });

  it("envelope element validation stays with the service classification", () => {
    // The envelope accepts unknown-shaped elements: the import service
    // classifies and skips the invalid ones with their reason.
    const payload = { count: 1, results: [{ unexpected: true }] };
    expect(extractElements(payload)).toEqual([{ unexpected: true }]);
  });
});

/*
describe("isPrivateAddress (SSRF ranges)", () => { ... }
describe("assertPublicHttpsUrl", () => { ... }
describe("fetchDataset (envelope pagination)", () => { ... }
*/
