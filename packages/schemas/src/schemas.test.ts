import { describe, expect, it } from "vitest";
import {
  createEntitySchema,
  parentSchema,
  slugSchema,
  updateEntitySchema,
} from "./entities.js";
import { loginSchema, wizardSchema } from "./auth.js";
import { updateSettingsSchema } from "./settings.js";
import { assetReferenceSchema, targetsAssetGateway } from "./templates/vocabulary.js";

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

describe("targetsAssetGateway (R1 untracked-reference guard)", () => {
  const UUID = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

  it("recognizes every form that resolves onto the asset gateway", () => {
    expect(targetsAssetGateway(`/api/assets/${UUID}`)).toBe(true);
    // Dot segments normalize onto the gateway.
    expect(targetsAssetGateway(`/api/./assets/${UUID}`)).toBe(true);
    expect(targetsAssetGateway(`/api/x/../assets/${UUID}`)).toBe(true);
    // Angle-bracketed Markdown destinations.
    expect(targetsAssetGateway(`< /api/assets/${UUID} >`)).toBe(true);
    // Percent-encoded destinations, as a renderer would decode them.
    expect(targetsAssetGateway(`/%61pi/assets/${UUID}`)).toBe(true);
    // Absolute URLs, whatever the origin: the browser resolves their
    // pathname, and a same-origin one would hit this instance's gateway.
    expect(targetsAssetGateway(`https://dm.example.com/api/assets/${UUID}`)).toBe(true);
    expect(targetsAssetGateway("https://elsewhere.net/api/assets/x")).toBe(true);
    expect(targetsAssetGateway("https://elsewhere.net/api/assets")).toBe(true);
  });

  it("leaves everything else alone", () => {
    expect(targetsAssetGateway("https://example.com/tower.png")).toBe(false);
    expect(targetsAssetGateway("illustration.jpg")).toBe(false);
    expect(targetsAssetGateway("/api/assets-x/y")).toBe(false);
    expect(targetsAssetGateway("/records/9a4f0c1e")).toBe(false);
    expect(targetsAssetGateway("[the map](/api/assets)")).toBe(false);
  });

  it("refuses asset paths in the asset-reference field until tracking ships", () => {
    const UUID = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
    expect(assetReferenceSchema.safeParse(`/api/assets/${UUID}`).success).toBe(false);
    expect(assetReferenceSchema.safeParse(`/api/./assets/${UUID}`).success).toBe(false);
    expect(assetReferenceSchema.safeParse(`https://dm.example.com/api/assets/${UUID}`).success).toBe(false);
    expect(assetReferenceSchema.safeParse("https://example.com/tower.png").success).toBe(true);
    expect(assetReferenceSchema.safeParse("illustration.jpg").success).toBe(true);
  });
});
