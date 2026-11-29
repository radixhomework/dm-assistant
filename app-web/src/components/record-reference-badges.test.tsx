import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { RecordSheet } from "./record-sheet.js";
import { renderWithProviders } from "../testing/render.js";
import type { Entity } from "../types.js";

/**
 * The render-time reference badges (external-references spec): the
 * sheet fetches the catalogue entries matching the record's title —
 * the accent/case-insensitive matching itself is server-side (the
 * badge-matching service spec covers it) — and displays one
 * source-labeled badge per entry, opening in a new tab (noopener).
 * No match, no badge section.
 */

beforeEach(() => {
  document.documentElement.lang = "en";
  document.body.innerHTML = "";
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (input === "/api/records/blinded/external-refs") {
      return {
        ok: true,
        json: async () => [
          {
            id: "ref1",
            sourceId: "s1",
            sourceName: "aidedd.org",
            kind: "monster",
            name: "Blinded",
            url: "https://aidedd.org/dnd/monstres.php?cle=goblin",
          },
          {
            id: "ref2",
            sourceId: "s2",
            sourceName: "5e.tools",
            kind: "monster",
            name: "Blinded",
            url: "https://5e.tools/bestiary.html#goblin",
          },
        ],
      };
    }
    if (input === "/api/records/epee-courte/external-refs") {
      return {
        ok: true,
        json: async () => [
          {
            id: "ref3",
            sourceId: "s1",
            sourceName: "aidedd.org",
            kind: "item",
            name: "Épée courte",
            url: "https://aidedd.org/dnd/objets.php?cle=epee-courte",
          },
        ],
      };
    }
    return { ok: true, json: async () => ({ fields: {}, mentions: [] }) };
  }));
});

function record(title = "Blinded", type = "conditions"): Entity {
  return {
    id: "r1",
    slug: title === "Épée courte" ? "epee-courte" : "blinded",
    type,
    perimeter: "world",
    title,
    tags: [],
    fields: {},
  };
}

describe("Reference badges on record sheets (external-references spec)", () => {
  it("shows one source-labeled badge per matching entry, new-tab links", async () => {
    renderWithProviders(<RecordSheet record={record()} />, { client: new QueryClient() });
    // The badges arrive through the per-sheet read — wait for them.
    await vi.waitFor(() =>
      expect(screen.getByRole("link", { name: "aidedd.org" })).toBeDefined(),
    );
    for (const source of ["aidedd.org", "5e.tools"]) {
      const badge = screen.getByRole("link", { name: source });
      expect(badge.getAttribute("href")).toBe(
        source === "aidedd.org"
          ? "https://aidedd.org/dnd/monstres.php?cle=goblin"
          : "https://5e.tools/bestiary.html#goblin",
      );
      expect(badge.getAttribute("target")).toBe("_blank");
      expect(badge.getAttribute("rel")).toBe("noopener");
    }
    // The tooltip carries the kind and the source.
    expect(
      screen
        .getByRole("link", { name: "aidedd.org" })
        .getAttribute("title"),
    ).toBe("Reference — aidedd.org, monster");
  });

  it("shows the badge for the accent-insensitive match the service returned", async () => {
    renderWithProviders(
      <RecordSheet record={record("Épée courte", "places")} />,
      { client: new QueryClient() },
    );
    await vi.waitFor(() =>
      expect(screen.getByRole("link", { name: "aidedd.org" })).toBeDefined(),
    );
    const badge = screen.getByRole("link", { name: "aidedd.org" });
    expect(badge.getAttribute("href")).toBe(
      "https://aidedd.org/dnd/objets.php?cle=epee-courte",
    );
    expect(badge.getAttribute("title")).toBe("Reference — aidedd.org, item");
  });

  it("shows no badge section when the title matches nothing", () => {
    document.body.innerHTML = "";
    renderWithProviders(<RecordSheet record={record("North realm", "places")} />, {
      client: new QueryClient(),
    });
    expect(screen.queryByRole("link", { name: "aidedd.org" })).toBeNull();
    expect(screen.queryByRole("link", { name: "5e.tools" })).toBeNull();
  });
});
