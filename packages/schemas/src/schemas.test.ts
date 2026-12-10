import { describe, expect, it } from "vitest";
import {
  createEntitySchema,
  parentSchema,
  slugSchema,
  updateEntitySchema,
} from "./entities.js";
import { loginSchema, wizardSchema } from "./auth.js";
import { updateSettingsSchema } from "./settings.js";
import { assetIdOfDestination, assetReferenceSchema } from "./templates/vocabulary.js";
import { parseAssetReferences } from "./templates/factory.js";

describe("entity schemas", () => {
  it("accepts a valid entity creation with defaults", () => {
    const parsed = createEntitySchema.parse({
      slug: "north-realm",
      type: "campaign",
      perimeter: "campaign",
      title: "The North Realm",
    });
    expect(parsed.tags).toEqual([]);
    expect(parsed.fields).toEqual({});
  });

  it("rejects an invalid slug", () => {
    expect(slugSchema.safeParse("Invalid Slug!").success).toBe(false);
    expect(slugSchema.safeParse("north-realm").success).toBe(true);
  });

  it("updates without touching the slug", () => {
    const parsed = updateEntitySchema.parse({ title: "New title" });
    expect(parsed.title).toBe("New title");
    expect("slug" in parsed).toBe(false);
  });

  it("accepts a hierarchy attachment", () => {
    const parsed = parentSchema.parse({
      parentSlug: "north-realm",
      kind: "chapter",
    });
    expect(parsed.parentSlug).toBe("north-realm");
  });
});

describe("auth schemas", () => {
  it("accepts a valid wizard payload", () => {
    const parsed = wizardSchema.parse({
      username: "dm",
      password: "a-long-enough-passphrase",
      displayName: "The DM",
      worldName: "My World",
    });
    expect(parsed.username).toBe("dm");
  });

  it("rejects a short password", () => {
    const result = wizardSchema.safeParse({
      username: "dm",
      password: "short",
      displayName: "The DM",
      worldName: "My World",
    });
    expect(result.success).toBe(false);
  });

  it("rejects a malformed login email", () => {
    expect(loginSchema.safeParse({ email: "not-an-email", password: "x" }).success).toBe(false);
  });
});

describe("settings schemas", () => {
  it("accepts partial updates", () => {
    const parsed = updateSettingsSchema.parse({ distanceUnit: "m" });
    expect(parsed.distanceUnit).toBe("m");
  });

  it("rejects an invalid unit", () => {
    expect(updateSettingsSchema.safeParse({ distanceUnit: "miles" }).success).toBe(
      false,
    );
  });
});

describe("asset reference form (assets change, round 2)", () => {
  const UUID = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

  it("accepts the exact /api/assets/<uuid> path", () => {
    expect(assetReferenceSchema.safeParse(`/api/assets/${UUID}`).success).toBe(true);
    expect(assetIdOfDestination(`/api/assets/${UUID}`)).toBe(UUID);
  });

  it("rejects an external URL and a malformed path", () => {
    for (const value of [
      "https://example.com/tower.png",
      "illustration.jpg",
      `/api/assets/not-a-uuid`,
      `/api/assets/${UUID}-extra`,
      "/api/./assets/not-a-uuid",
      "/api/assets-x/y",
      "/records/9a4f0c1e",
    ]) {
      const result = assetReferenceSchema.safeParse(value);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toEqual([]);
      }
    }
  });

  it("resolves destinations like the renderer would", () => {
    // Dot segments normalize onto the gateway.
    expect(assetIdOfDestination(`/api/./assets/${UUID}`)).toBe(UUID);
    expect(assetIdOfDestination(`/api/x/../assets/${UUID}`)).toBe(UUID);
    // Angle-bracketed Markdown destinations.
    expect(assetIdOfDestination(`< /api/assets/${UUID} >`)).toBe(UUID);
    // Percent-encoded destinations, as a renderer would decode them.
    expect(assetIdOfDestination(`/%61pi/assets/${UUID}`)).toBe(UUID);
    // Absolute URLs, whatever the origin: the browser resolves their
    // pathname, and a same-origin one would hit this instance's gateway.
    expect(assetIdOfDestination(`https://dm.example.com/api/assets/${UUID}`)).toBe(UUID);
    // Everything else names no asset.
    expect(assetIdOfDestination("https://example.com/tower.png")).toBeNull();
    expect(assetIdOfDestination("https://elsewhere.net/api/assets/x")).toBeNull();
    expect(assetIdOfDestination("/api/assets")).toBeNull();
  });
});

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
        "![map[1]](/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b 'the map') ![t](/api/assets/0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b 'x')",
    });
    expect(parsed.assetIds).toEqual([
      "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b",
      "0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b",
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
});
