import { describe, expect, it } from "vitest";
import {
  createExternalRefSchema,
  createExternalSourceSchema,
  normalizeKind,
  refImportEntrySchema,
  refImportFileSchema,
  resolveUrlTemplate,
  updateExternalRefSchema,
  updateExternalSourceSchema,
} from "./external-refs.js";

const aidedd = "https://aidedd.org/dnd/monstres.php?cle={name}";

describe("normalizeKind (tags-parity rules)", () => {
  it("trims, lowercases and collapses internal whitespace", () => {
    expect(normalizeKind("  Monster   Hunt  ")).toBe("monster hunt");
    expect(normalizeKind("SPELL")).toBe("spell");
  });

  it("keeps accents — kinds match like stored text, not like search tokens", () => {
    expect(normalizeKind("Objet Magique")).toBe("objet magique");
  });
});

describe("external source schemas", () => {
  it("accepts a source without a URL template (template is optional)", () => {
    expect(createExternalSourceSchema.safeParse({ name: "5e.tools" }).success).toBe(true);
  });

  it("accepts a template carrying the {name} placeholder", () => {
    const parsed = createExternalSourceSchema.safeParse({
      name: "aidedd.org",
      urlTemplate: aidedd,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.urlTemplate).toBe(aidedd);
  });

  it("rejects a template without the {name} placeholder", () => {
    expect(
      createExternalSourceSchema.safeParse({
        name: "aidedd.org",
        urlTemplate: "https://aidedd.org/dnd/monstres.php",
      }).success,
    ).toBe(false);
  });

  it("rejects a template that is not an absolute http(s) URL", () => {
    expect(
      createExternalSourceSchema.safeParse({
        name: "aidedd.org",
        urlTemplate: "/dnd/{name}",
      }).success,
    ).toBe(false);
    expect(
      createExternalSourceSchema.safeParse({
        name: "aidedd.org",
        urlTemplate: "javascript:{name}",
      }).success,
    ).toBe(false);
  });

  it("lets an update clear the template with null and toggle enabled", () => {
    const parsed = updateExternalSourceSchema.safeParse({
      urlTemplate: null,
      enabled: false,
    });
    expect(parsed.success).toBe(true);
  });
});

describe("external ref entry schemas", () => {
  it("normalizes the kind and keeps the name verbatim", () => {
    const parsed = createExternalRefSchema.safeParse({
      sourceId: "7e6c1c7e-8b1a-4c3e-9d2f-1a2b3c4d5e6f",
      kind: "  Monster   ",
      name: "Goblin",
      url: "https://aidedd.org/dnd/monstres.php?cle=goblin",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.kind).toBe("monster");
  });

  it("rejects a kind empty after normalization", () => {
    expect(
      createExternalRefSchema.safeParse({
        sourceId: "7e6c1c7e-8b1a-4c3e-9d2f-1a2b3c4d5e6f",
        kind: "   ",
        name: "Goblin",
        url: "https://aidedd.org/dnd/monstres.php?cle=goblin",
      }).success,
    ).toBe(false);
  });

  it("rejects non-http URLs (javascript: and relative)", () => {
    for (const url of ["javascript:alert(1)", "/dnd/goblin", "not a url"]) {
      expect(
        createExternalRefSchema.safeParse({
          sourceId: "7e6c1c7e-8b1a-4c3e-9d2f-1a2b3c4d5e6f",
          kind: "monster",
          name: "Goblin",
          url,
        }).success,
      ).toBe(false);
    }
  });

  it("accepts an http URL (not only https) and trims the name", () => {
    const parsed = updateExternalRefSchema.safeParse({
      name: "  Goblin  ",
      url: "http://aidedd.org/dnd/monstres.php?cle=goblin",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.name).toBe("Goblin");
  });
});

describe("bulk import format", () => {
  const entry = {
    kind: "monster",
    name: "Goblin",
    url: "https://5e.tools/bestiary.html#goblin",
  };

  it("accepts the bare-array file", () => {
    expect(refImportFileSchema.safeParse([entry]).success).toBe(true);
    expect(refImportFileSchema.safeParse([]).success).toBe(true);
  });

  it("rejects a non-array root (object envelopes are not the refs format)", () => {
    expect(refImportFileSchema.safeParse({ results: [entry] }).success).toBe(false);
  });

  it("flags invalid elements instead of failing the whole file parse", () => {
    // The service safeParses per element: a bad URL or an empty kind
    // marks that element skipped, the run keeps going.
    expect(refImportEntrySchema.safeParse({ ...entry, url: "javascript:x" }).success).toBe(false);
    expect(refImportEntrySchema.safeParse({ ...entry, kind: "  " }).success).toBe(false);
    expect(refImportEntrySchema.safeParse({ ...entry, name: "" }).success).toBe(false);
    expect(refImportEntrySchema.safeParse(entry).success).toBe(true);
  });
});

describe("resolveUrlTemplate", () => {
  it("substitutes {name} verbatim — the DM adjusts to the site's slug", () => {
    expect(resolveUrlTemplate(aidedd, "Gobelin")).toBe(
      "https://aidedd.org/dnd/monstres.php?cle=Gobelin",
    );
    // Replacement directives in the name stay literal (round-4 review).
    expect(resolveUrlTemplate("https://example.com/{name}", "$$ $& $1")).toBe(
      "https://example.com/$$ $& $1",
    );
    expect(resolveUrlTemplate("https://5e.tools/search?q={name}", "Épée courte")).toBe(
      "https://5e.tools/search?q=Épée courte",
    );
  });
});
