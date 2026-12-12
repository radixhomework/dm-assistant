import { describe, expect, it } from "vitest";
import { parseAssetReferences } from "./asset-references.js";

describe("parseAssetReferences", () => {
  const A = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
  const B = "0b1e2f3a-4c5d-6e7f-8a9b-0c1d2e3f4a5b";

  it("finds an asset-typed field and a prose image", () => {
    const parsed = parseAssetReferences({
      illustration: `/api/assets/${A}`,
      dm_summary: `See ![map](/api/assets/${B}) and ![titled](/api/assets/${A} "the map")`,
      title: "Not scanned",
    });
    expect(parsed.assetIds).toEqual([A, B]);
    expect(parsed.foreign).toEqual([]);
  });

  it("collapses duplicates and ignores plain links", () => {
    const parsed = parseAssetReferences({
      illustration: `/api/assets/${A}`,
      dm_summary: `[a link](/api/assets/${A}) ![same](/api/assets/${A})`,
    });
    expect(parsed.assetIds).toEqual([A]);
    expect(parsed.foreign).toEqual([]);
  });

  it("reports an external image destination with its field", () => {
    const parsed = parseAssetReferences({
      dm_summary: "![tower](https://example.com/tower.png)",
    });
    expect(parsed.assetIds).toEqual([]);
    expect(parsed.foreign).toEqual([
      { key: "dm_summary", destination: "https://example.com/tower.png" },
    ]);
  });

  it("reads asset and foreign sources from HTML image blocks", () => {
    const parsed = parseAssetReferences({
      dm_summary: `<div>
<IMG alt="map > label" SRC=/api/assets/${A}>
<img src="https://example.com/a.png?x=1&amp;y=2">
</div>`,
    });
    expect(parsed.assetIds).toEqual([A]);
    expect(parsed.foreign).toEqual([
      { key: "dm_summary", destination: "https://example.com/a.png?x=1&y=2" },
    ]);
  });

  it("ignores HTML image text in comments, code, and attributes", () => {
    const parsed = parseAssetReferences({
      dm_summary: [
        '<!-- <img src="https://example.com/comment.png"> -->',
        '',
        '`<img src="https://example.com/code.png">`',
        '',
        `<div title='<img src="https://example.com/attribute.png">'></div>`,
      ].join("\n"),
    });
    expect(parsed).toEqual({ assetIds: [], foreign: [] });
  });

  it("finds images after code spans with pipes in table cells", () => {
    const parsed = parseAssetReferences({
      dm_summary: [
        "| Code | Map |",
        "| --- | --- |",
        `| \`a | b\` | ![map](/api/assets/${A}) |`,
        "| `x | y` | ![ext](https://example.com/table.png) |",
      ].join("\n"),
    });
    expect(parsed.assetIds).toEqual([A]);
    expect(parsed.foreign).toEqual([
      { key: "dm_summary", destination: "https://example.com/table.png" },
    ]);
  });

  it("finds an image at the start of a typed block and ignores image syntax in a reference name", () => {
    const parsed = parseAssetReferences({
      dm_summary: [
        ":::attention",
        "    ![code](https://example.com/code.png)",
        "",
        `![map](/api/assets/${A})`,
        ":::",
        "",
        '$"![reference name](https://example.com/reference.png)"',
      ].join("\n"),
    });
    expect(parsed).toEqual({ assetIds: [A], foreign: [] });
  });

  it("reports a gateway path that is not a valid uuid", () => {
    const parsed = parseAssetReferences({
      dm_summary: "![map](/api/assets/not-a-uuid)",
    });
    expect(parsed.assetIds).toEqual([]);
    expect(parsed.foreign[0]).toMatchObject({ key: "dm_summary" });
  });

  it("reports a foreign value in an asset-typed field", () => {
    const parsed = parseAssetReferences({
      illustration: "https://example.com/map.png",
    });
    expect(parsed.assetIds).toEqual([]);
    expect(parsed.foreign).toEqual([
      { key: "illustration", destination: "https://example.com/map.png" },
    ]);
  });

  it("recognizes single-quoted titles and bracketed alt text", () => {
    const parsed = parseAssetReferences({
      dm_summary:
        "![map[1]](/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b 'the map') ![t](/api/assets/0b1e2f3a-4c5d-6e7f-8a9b-0c1d2e3f4a5b 'x')",
    });
    expect(parsed.assetIds).toEqual([
      "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b",
      "0b1e2f3a-4c5d-6e7f-8a9b-0c1d2e3f4a5b",
    ]);
    expect(parsed.foreign).toEqual([]);
  });

  it("refuses an absolute gateway URL as a prose image destination", () => {
    // A resolver would see the same uuid; the stored text is what the
    // browser loads — an absolute URL is an external image.
    const parsed = parseAssetReferences({
      dm_summary: "![map](https://other.example/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b)",
    });
    expect(parsed.assetIds).toEqual([]);
    expect(parsed.foreign[0]).toMatchObject({ key: "dm_summary" });
  });

  it("keeps a live image after an escaped backtick inside a code span", () => {
    // CommonMark: the backslash is literal inside a code span, so the
    // second backtick closes the span and the image renders (PR review
    // of 2026-12-07). A naive escaped-backtick parking would hide it.
    const text = [
      "`a\\`",
      "![map](/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b)",
      "`",
    ].join("\n");
    const parsed = parseAssetReferences({ dm_summary: text });
    expect(parsed.assetIds).toEqual(["9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b"]);
    expect(parsed.foreign).toEqual([]);
  });

  it("keeps a live image after an unmatched opening backtick", () => {
    // A backtick string with no closer of its length is literal text:
    // the image after it renders, so it must stay tracked (PR review
    // of 2026-12-10).
    const parsed = parseAssetReferences({ dm_summary: `\` ![map](/api/assets/${A})` });
    expect(parsed.assetIds).toEqual([A]);
    expect(parsed.foreign).toEqual([]);
  });

  it("keeps a live image whose alt text holds a code span", () => {
    const parsed = parseAssetReferences({
      dm_summary: `![a \`code\` b](/api/assets/${A}) ![a \`[x]\` b](/api/assets/${B}) ![\`x\`](/api/assets/${A})`,
    });
    expect(parsed.assetIds).toEqual([A, B]);
    expect(parsed.foreign).toEqual([]);
  });

  it("reads an image written inside another image's alt text as text", () => {
    // The inner image is the outer one's alternative text: the editor
    // renders one image, so the inner destination is neither tracked
    // nor refused (PR review of 2026-12-11).
    const parsed = parseAssetReferences({
      dm_summary: `![![inner](https://example.com/x.png)](/api/assets/${A})`,
    });
    expect(parsed.assetIds).toEqual([A]);
    expect(parsed.foreign).toEqual([]);
  });

  it("tracks images wherever the renderer shows them", () => {
    const prose = [
      "- item",
      `  - nested ![map](/api/assets/${A})`,
      `> quoted ![map](/api/assets/${B})`,
      "",
      "| a | b |",
      "|---|---|",
      `| ![map](/api/assets/${A}) | ![t](https://example.com/tower.png) |`,
      "",
      `[![map](/api/assets/${B})](https://example.com)`,
      "",
      "![ref][map]",
      "",
      `[map]: /api/assets/${A}`,
    ].join("\n");
    const parsed = parseAssetReferences({ dm_summary: prose });
    expect(parsed.assetIds).toEqual([A, B]);
    expect(parsed.foreign).toEqual([
      { key: "dm_summary", destination: "https://example.com/tower.png" },
    ]);
  });

  it("ignores image-like text inside code", () => {
    const inline = "Text `![tower](https://example.com/tower.png)` in code";
    const fenced = [
      "Fenced:",
      "",
      "```md",
      "![tower](https://example.com/tower.png)",
      "```",
    ].join("\n");
    const parsed = parseAssetReferences({
      dm_summary: `${inline}\n\n${fenced}`,
    });
    expect(parsed.assetIds).toEqual([]);
    expect(parsed.foreign).toEqual([]);
  });

  it("sees an image exactly where the editor's parser sees one", () => {
    // The scanner reads the tokens of the editor's own Markdown parser
    // (PR review of 2026-12-10): none of these renders an image, so
    // none may be refused as a foreign one.
    const notImages = [
      "``![tower](https://example.com/tower.png)``",
      "`a`` ![tower](https://example.com/tower.png)`",
      "~~~\n![tower](https://example.com/tower.png)\n~~~",
      "Intro:\n\n    `x` and ![tower](https://example.com/tower.png)",
      "\\![map](https://example.com/tower.png)",
    ];
    for (const prose of notImages) {
      const parsed = parseAssetReferences({ dm_summary: prose });
      expect(parsed.assetIds, prose).toEqual([]);
      expect(parsed.foreign, prose).toEqual([]);
    }
  });

  it("keeps code between a label and its destination from forming an image", () => {
    // `![map]`, a code span, then the parentheses: three text pieces.
    const parsed = parseAssetReferences({
      dm_summary: "![map]`code`(https://example.com/tower.png)",
    });
    expect(parsed.assetIds).toEqual([]);
    expect(parsed.foreign).toEqual([]);
  });
});
