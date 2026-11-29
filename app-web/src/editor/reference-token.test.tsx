import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProseEditor } from "./prose-editor.js";
import { renderWithProviders } from "../testing/render.js";

/**
 * The `$name` reference token (external-references spec): the reading
 * view resolves enabled catalogue entries matching the token name and
 * renders source-labeled links WITHOUT the $ marker (mentions drop @);
 * each link opens the deep URL in a new tab. No match keeps the $
 * marker with the dead-link style. The editable editor keeps the
 * `$name` chip. The tokenizer rules (word-start, dollar amounts,
 * quoted spaced names) hold the round-trip corpus
 * (probe/references.md).
 */

const CATALOGUE = [
  { id: "r1", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "goblin", url: "https://aidedd.org/dnd/monstres.php?cle=goblin" },
  { id: "r2", sourceId: "s2", sourceName: "5e.tools", kind: "monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" },
  { id: "r3", sourceId: "s1", sourceName: "aidedd.org", kind: "item", name: "Épée courte", url: "https://aidedd.org/dnd/objets.php?cle=epee-courte" },
];

beforeEach(() => {
  document.documentElement.lang = "en";
  document.body.innerHTML = "";
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (input === "/api/external-refs") {
      return { ok: true, json: async () => CATALOGUE };
    }
    return { ok: true, json: async () => null };
  }));
});

describe("Reference token render (external-references spec)", () => {
  it("renders every matching entry as a source-labeled link", async () => {
    renderWithProviders(
      <ProseEditor markdown="Un $Goblin rôde." readonly frame={false} />,
    );
    await vi.waitFor(() =>
      expect(document.querySelectorAll("a.reference-token-link")).toHaveLength(2),
    );
    const links = [...document.querySelectorAll("a.reference-token-link")] as HTMLAnchorElement[];
    expect(links.map((link) => link.getAttribute("href")).sort()).toEqual([
      "https://5e.tools/bestiary.html#goblin",
      "https://aidedd.org/dnd/monstres.php?cle=goblin",
    ]);
    expect(links[0]?.getAttribute("rel")).toBe("noopener");
    // Reading mode drops the $ marker (mentions drop @); the tooltip
    // carries our catalogue metadata only.
    expect(links.every((link) => !link.textContent?.includes("$"))).toBe(true);
    expect(links[0]?.getAttribute("title")).toContain("aidedd.org");
  });

  it("renders marked plain text when the entry does not match", async () => {
    renderWithProviders(
      <ProseEditor markdown="Un $Introuvable rôde." readonly frame={false} />,
    );
    await vi.waitFor(() =>
      expect(document.querySelector(".reference-token.dead-link")).not.toBeNull(),
    );
    expect(document.querySelector("a.reference-token-link")).toBeNull();
  });

  it("keeps the $name chip in the editable editor", async () => {
    renderWithProviders(
      <ProseEditor markdown="Un $Goblin rôde." frame={false} />,
    );
    await vi.waitFor(() =>
      expect(document.querySelector(".reference-token")).not.toBeNull(),
    );
    // No link in the editable chip: the editor is the authoring surface.
    expect(document.querySelector("a.reference-token-link")).toBeNull();
  });
});
