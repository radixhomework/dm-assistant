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
import { errorCodes } from "./error-codes.js";
import { createFolderSchema, folderNameSchema, moveAssetSchema } from "./folders.js";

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

describe("error codes contract", () => {
  it("covers the folder codes", () => {
    for (const code of ["folder_name_taken", "folder_name_invalid", "folder_not_found"]) {
      expect(errorCodes).toContain(code);
    }
  });

  it("keeps every code stable-shaped and unique", () => {
    expect(new Set(errorCodes).size).toBe(errorCodes.length);
    for (const code of errorCodes) {
      expect(code).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
    }
  });
});

describe("folder schemas", () => {
  it("trims the name and refuses an empty one", () => {
    expect(folderNameSchema.parse("  Maps  ")).toBe("Maps");
    expect(folderNameSchema.safeParse("   ").success).toBe(false);
    expect(createFolderSchema.parse({ name: " Maps " })).toEqual({ name: "Maps" });
  });

  it("accepts a null folderId for a move to uncategorized", () => {
    expect(moveAssetSchema.safeParse({ folderId: null }).success).toBe(true);
    expect(moveAssetSchema.safeParse({ folderId: "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b" }).success).toBe(true);
    expect(moveAssetSchema.safeParse({ folderId: "not-a-uuid" }).success).toBe(false);
    expect(moveAssetSchema.safeParse({}).success).toBe(false);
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
