import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildExtensions } from "./extensions.js";

/** A headless editor on the shared extension set; the reading view is
 * the same editor with editing off. */
function render(markdown: string, editable: boolean): Editor {
  return new Editor({
    extensions: buildExtensions(),
    content: markdown,
    contentType: "markdown",
    editable,
  });
}

function mount(editor: Editor): HTMLElement {
  const host = document.createElement("div");
  host.appendChild(editor.view.dom);
  return host;
}

describe("gap marker decoration", () => {
  it("renders an annotated marker as the badge icon followed by the note", () => {
    const editor = render("Founded long ago. [TO BE SPECIFIED: founding date]", false);
    const dom = mount(editor);
    const badges = dom.querySelectorAll(".gap-marker-badge");
    expect(badges).toHaveLength(1);
    expect(badges[0]!.querySelector("svg")).not.toBeNull();
    expect(badges[0]!.getAttribute("aria-hidden")).toBe("true");
    expect([...dom.querySelectorAll(".gap-marker-note")].map((n) => n.textContent)).toEqual([
      "founding date",
    ]);
    // Everything else in the marker is hidden text: words, colon, bracket.
    expect([...dom.querySelectorAll(".gap-marker-literal")].map((n) => n.textContent)).toEqual([
      "[TO BE SPECIFIED: ",
      "]",
    ]);
    editor.destroy();
  });

  it("renders a bare marker as the badge icon alone", () => {
    const editor = render("[TO BE SPECIFIED]", false);
    const dom = mount(editor);
    expect(dom.querySelectorAll(".gap-marker-badge")).toHaveLength(1);
    expect(dom.querySelectorAll(".gap-marker-note")).toHaveLength(0);
    editor.destroy();
  });

  it("finds the note even when it repeats the literal's words", () => {
    const editor = render("[TO BE SPECIFIED: SPECIFIED rules]", false);
    const dom = mount(editor);
    expect([...dom.querySelectorAll(".gap-marker-note")].map((n) => n.textContent)).toEqual([
      "SPECIFIED rules",
    ]);
    editor.destroy();
  });

  it("finds a marker whose note is partly in bold", () => {
    // Two text nodes: the note starts plain and ends in a strong mark.
    const markdown = "Founded. [TO BE SPECIFIED: founding **date**]";
    const editor = render(markdown, false);
    const dom = mount(editor);
    expect(dom.querySelectorAll(".gap-marker-badge")).toHaveLength(1);
    expect([...dom.querySelectorAll(".gap-marker-note")].map((n) => n.textContent)).toEqual([
      "founding ",
      "date",
    ]);
    expect([...dom.querySelectorAll(".gap-marker-literal")].map((n) => n.textContent)).toEqual([
      "[TO BE SPECIFIED: ",
      "]",
    ]);
    expect(dom.textContent).toContain(markdown.replace("**", "").replace("**", ""));
    const backslash = String.fromCharCode(92);
    expect(editor.getMarkdown().replaceAll(backslash, "").trim()).toBe(markdown);
    editor.destroy();
  });

  it("leaves a marker whose own words are split by formatting literal", () => {
    // The stored markdown reads `[TO BE **SPECIFIED**: ...]`: the
    // uppercase literal is gone, the inventory does not list it, so the
    // reading view shows no badge either.
    const editor = render("Soon. [TO BE **SPECIFIED**: the date]", false);
    const dom = mount(editor);
    expect(dom.querySelectorAll(".gap-marker-badge")).toHaveLength(0);
    expect(dom.querySelectorAll(".gap-marker-literal")).toHaveLength(0);
    editor.destroy();
  });

  it("does not join text across an inline node", () => {
    // A hard break between the words: no node run holds the marker.
    const editor = render("[TO BE\nSPECIFIED: the date]", false);
    const dom = mount(editor);
    expect(dom.querySelectorAll(".gap-marker-badge")).toHaveLength(0);
    editor.destroy();
  });

  it("does not decorate marker-like text", () => {
    const editor = render("A [TO BE SPECIFIEDX] typo and a [to be specified] variant.", false);
    const dom = mount(editor);
    expect(dom.querySelectorAll(".gap-marker-badge")).toHaveLength(0);
    editor.destroy();
  });

  it("keeps the literal marker in the document text and in the markdown", () => {
    const markdown = "Founded long ago. [TO BE SPECIFIED: founding date]";
    const editor = render(markdown, false);
    const dom = mount(editor);
    // Copying the paragraph yields the marker as typed.
    expect(dom.textContent).toContain(markdown);
    // The serializer escapes the brackets; the marker is unchanged.
    const backslash = String.fromCharCode(92);
    expect(editor.getMarkdown().replaceAll(backslash, "").trim()).toBe(markdown);
    editor.destroy();
  });

  it("leaves the editing view literal", () => {
    const editor = render("Founded long ago. [TO BE SPECIFIED: founding date]", true);
    const dom = mount(editor);
    expect(dom.querySelectorAll(".gap-marker-badge")).toHaveLength(0);
    expect(dom.querySelectorAll(".gap-marker-literal, .gap-marker-note")).toHaveLength(0);
    editor.destroy();
  });
});
