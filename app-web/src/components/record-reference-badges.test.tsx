import { QueryClient } from "@tanstack/react-query";
import { act } from "@testing-library/react";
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
 * source-labeled badge per entry, opening in a new tab (noopener),
 * with nothing on hover (DM decision). No match, no badge section.
 */

const MATCHES: Record<string, Array<Record<string, string>>> = {
  blinded: [
    { id: "ref1", sourceId: "s1", sourceName: "aidedd.org", kind: "condition", name: "Blinded", url: "https://aidedd.org/dnd/etats.php?cle=blinded" },
    { id: "ref2", sourceId: "s2", sourceName: "5e.tools", kind: "condition", name: "Blinded", url: "https://5e.tools/conditions.html#blinded" },
  ],
  "epee-courte": [
    { id: "ref3", sourceId: "s1", sourceName: "aidedd.org", kind: "item", name: "Épée courte", url: "https://aidedd.org/dnd/objets.php?cle=epee-courte" },
  ],
  "north-realm": [],
};

const fetchMock = vi.fn();

beforeEach(() => {
  document.documentElement.lang = "en";
  document.body.innerHTML = "";
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input: string) => {
    const slug = /^\/api\/records\/([a-z-]+)\/external-refs$/.exec(input)?.[1];
    if (slug) {
      return { ok: true, json: async () => MATCHES[slug] ?? [] };
    }
    return { ok: true, json: async () => ({ fields: {}, mentions: [] }) };
  });
  vi.stubGlobal("fetch", fetchMock);
});

function record(slug: string, title: string, type = "places"): Entity {
  return { id: "r1", slug, type, perimeter: "world", title, tags: [], fields: {} };
}

/** Waits until every request issued so far has answered and been read. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.all(
      fetchMock.mock.results.map((result) => result.value.then((response: Response) => response.json())),
    );
  });
}

describe("Reference badges on record sheets (external-references spec)", () => {
  it("shows one source-labeled badge per matching entry, new-tab links", async () => {
    renderWithProviders(<RecordSheet record={record("blinded", "Blinded", "conditions")} />, {
      client: new QueryClient(),
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("link", { name: "aidedd.org" })).toBeDefined(),
    );
    const expected: Record<string, string> = {
      "aidedd.org": "https://aidedd.org/dnd/etats.php?cle=blinded",
      "5e.tools": "https://5e.tools/conditions.html#blinded",
    };
    for (const [source, url] of Object.entries(expected)) {
      const badge = screen.getByRole("link", { name: source });
      expect(badge.getAttribute("href")).toBe(url);
      expect(badge.getAttribute("target")).toBe("_blank");
      expect(badge.getAttribute("rel")).toBe("noopener");
    }
  });

  it("carries no tooltip: nothing happens on hover (DM decision)", async () => {
    renderWithProviders(<RecordSheet record={record("blinded", "Blinded", "conditions")} />, {
      client: new QueryClient(),
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("link", { name: "5e.tools" })).toBeDefined(),
    );
    const badges = screen
      .getAllByRole("link")
      .filter((link) => link.getAttribute("target") === "_blank");
    expect(badges).toHaveLength(2);
    expect(badges.every((badge) => !badge.hasAttribute("title"))).toBe(true);
  });

  it("shows the badge for the accent-insensitive match the service returned", async () => {
    renderWithProviders(<RecordSheet record={record("epee-courte", "Épée courte")} />, {
      client: new QueryClient(),
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("link", { name: "aidedd.org" })).toBeDefined(),
    );
    expect(screen.getByRole("link", { name: "aidedd.org" }).getAttribute("href")).toBe(
      "https://aidedd.org/dnd/objets.php?cle=epee-courte",
    );
  });

  it("shows no badge section once an empty match has been read", async () => {
    renderWithProviders(<RecordSheet record={record("north-realm", "North realm")} />, {
      client: new QueryClient(),
    });
    await settle();
    // The sheet's own read answered [] for this record: the absence is
    // a resolved answer, not a request still in flight.
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/records/north-realm/external-refs",
      expect.anything(),
    );
    expect(screen.queryByRole("link", { name: "aidedd.org" })).toBeNull();
    expect(screen.queryByRole("link", { name: "5e.tools" })).toBeNull();
  });
});
