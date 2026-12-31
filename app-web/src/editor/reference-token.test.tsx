import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProseEditor } from "./prose-editor.js";
import { renderWithProviders } from "../testing/render.js";

/**
 * The `$name` reference token in reading view (external-references
 * spec): links resolve from the catalogue and render WITHOUT the `$`
 * marker, as mentions drop `@`; one match reads as the bare name,
 * several matches carry their source label and are separated. Nothing
 * happens on hover. The dead-link mark appears only once the catalogue
 * has answered without a match. The editable editor keeps the
 * `$name` chip. The tokenizer grammar holds the round-trip corpus
 * (probe/references.md) and its own unit tests.
 */

const CATALOGUE = [
  { id: "r1", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "goblin", url: "https://aidedd.org/dnd/monstres.php?cle=goblin" },
  { id: "r2", sourceId: "s2", sourceName: "5e.tools", kind: "monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" },
  { id: "r3", sourceId: "s1", sourceName: "aidedd.org", kind: "item", name: "Épée courte", url: "https://aidedd.org/dnd/objets.php?cle=epee-courte" },
];

function stubCatalogue(answer: () => Promise<unknown>): void {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (input === "/api/external-refs") {
      return { ok: true, json: answer };
    }
    return { ok: true, json: async () => null };
  }));
}

/** The catalogue request itself fails (the wrapper rethrows it). */
function stubCatalogueFailure(): void {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (input === "/api/external-refs") {
      throw new Error("offline");
    }
    return { ok: true, json: async () => null };
  }));
}

const answered = () => async () => CATALOGUE;
const links = () =>
  [...document.querySelectorAll("a.reference-token-link")] as HTMLAnchorElement[];
const token = () => document.querySelector(".reference-token");

beforeEach(() => {
  document.documentElement.lang = "en";
  document.body.innerHTML = "";
  stubCatalogue(answered());
});

describe("Reference token in reading view (external-references spec)", () => {
  it("renders a single match as the bare name linking to the deep URL", async () => {
    renderWithProviders(
      <ProseEditor markdown={'Une $"Épée courte" au fourreau.'} readonly frame={false} />,
    );
    await vi.waitFor(() => expect(links()).toHaveLength(1));
    expect(links()[0]?.getAttribute("href")).toBe(
      "https://aidedd.org/dnd/objets.php?cle=epee-courte",
    );
    expect(links()[0]?.getAttribute("target")).toBe("_blank");
    expect(links()[0]?.getAttribute("rel")).toBe("noopener");
    // No $ marker (mentions drop @) and no source label when unambiguous.
    expect(token()?.textContent).toBe("Épée courte");
  });

  it("labels and separates the links when several sources match", async () => {
    renderWithProviders(<ProseEditor markdown="Un $Goblin rôde." readonly frame={false} />);
    await vi.waitFor(() => expect(links()).toHaveLength(2));
    expect(links().map((link) => link.getAttribute("href")).sort()).toEqual([
      "https://5e.tools/bestiary.html#goblin",
      "https://aidedd.org/dnd/monstres.php?cle=goblin",
    ]);
    // Two identical names never run together: each link carries its
    // source label, and a separator tells them apart.
    expect(token()?.textContent).toBe("goblin (aidedd.org) · Goblin (5e.tools)");
  });

  it("carries no tooltip: nothing happens on hover (DM decision)", async () => {
    renderWithProviders(<ProseEditor markdown="Un $Goblin rôde." readonly frame={false} />);
    await vi.waitFor(() => expect(links()).toHaveLength(2));
    // The two links resolved, so the token container is in the DOM:
    // two links, their two source labels and one separator.
    const container = token() as HTMLElement;
    expect(container.querySelectorAll(".reference-token-separator")).toHaveLength(1);
    expect(container.querySelectorAll(".reference-token-source")).toHaveLength(2);
    const hovered: Element[] = [container, ...container.querySelectorAll("*")];
    expect(hovered.every((element) => !element.hasAttribute("title"))).toBe(true);
  });

  it("marks the token only once the catalogue answered without a match", async () => {
    renderWithProviders(
      <ProseEditor markdown="Un $Introuvable rôde." readonly frame={false} />,
    );
    await vi.waitFor(() =>
      expect(token()?.classList.contains("dead-link")).toBe(true),
    );
    expect(token()?.textContent).toBe("$Introuvable");
    expect(links()).toHaveLength(0);
  });

  it("reads as the bare name while the catalogue is still loading", async () => {
    stubCatalogue(() => new Promise<never>(() => undefined));
    renderWithProviders(
      <ProseEditor markdown="Un $Introuvable rôde." readonly frame={false} />,
    );
    // The editor mounts asynchronously; the token appears before the
    // catalogue ever answers.
    await vi.waitFor(() => expect(token()).not.toBeNull());
    expect(token()?.textContent).toBe("Introuvable");
    expect(token()?.classList.contains("dead-link")).toBe(false);
    expect(links()).toHaveLength(0);
  });

  it("reads as the bare name when the catalogue could not be read", async () => {
    stubCatalogueFailure();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderWithProviders(
      <ProseEditor markdown="Un $Introuvable rôde." readonly frame={false} />,
      { client },
    );
    await vi.waitFor(() =>
      expect(client.getQueryState(["external-refs"])?.status).toBe("error"),
    );
    // An unread catalogue is not a dead reference: no mark, no link.
    expect(token()?.textContent).toBe("Introuvable");
    expect(token()?.classList.contains("dead-link")).toBe(false);
    expect(links()).toHaveLength(0);
  });

  it("shows the chip without its $ in the editable editor", async () => {
    renderWithProviders(<ProseEditor markdown="Un $Goblin rôde." frame={false} />);
    await vi.waitFor(() => expect(token()).not.toBeNull());
    // The trigger is not part of the name (issue #33); the chip keeps
    // its class, so its style tells the token apart from the prose.
    expect(token()?.textContent).toBe("Goblin");
    expect(token()?.classList.contains("reference-token")).toBe(true);
    // No link in the editable chip: the editor is the authoring surface.
    expect(links()).toHaveLength(0);
  });
});
