import { describe, expect, it } from "vitest";
import type { Editor } from "@tiptap/core";
import { escapeReferenceName, unescapeReferenceName } from "./reference-node.js";
import { canonicalizeMarkdown } from "./round-trip/canonicalize.js";
import { createRoundTripEditor, roundTrip } from "./round-trip/round-trip.js";

/**
 * The `$name` tokenizer and serializer (external-references spec): the
 * plain form reads back only letters, digits and dashes after a leading
 * letter — sentence punctuation stays prose; the quoted form carries
 * everything else, with a backslash escaping the next character. The
 * byte-for-byte corpus bar lives in round-trip/ (probe/references.md);
 * these tests pin the grammar case by case.
 */

type Parsed = { names: string[]; markdown: string; text: string };

/** Parses markdown through the real editor extensions. */
function parse(markdown: string): Parsed {
  const editor = createRoundTripEditor();
  try {
    editor.commands.setContent(markdown, { contentType: "markdown" });
    const names: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === "reference") names.push(String(node.attrs.id));
    });
    return { names, markdown: editor.getMarkdown(), text: editor.getText() };
  } finally {
    editor.destroy();
  }
}

describe("reference token escapes", () => {
  it("escapes only the quote and the backslash, never a dollar", () => {
    expect(escapeReferenceName('Épée "x" \\ 5$$ & $&')).toBe(
      'Épée \\"x\\" \\\\ 5$$ & $&',
    );
  });

  it("round-trips through unescape", () => {
    const name = 'Sac \\" noir \\ 5$ (réserve)';
    expect(unescapeReferenceName(escapeReferenceName(name))).toBe(name);
  });
});

describe("reference token plain form", () => {
  it("keeps sentence punctuation outside the token", () => {
    const parsed = parse("$Goblin. A $Goblin, a $Goblin! and $Goblin's dash.");
    expect(parsed.names).toEqual(["Goblin", "Goblin", "Goblin", "Goblin"]);
    expect(parsed.markdown).toBe(
      "$Goblin. A $Goblin, a $Goblin! and $Goblin's dash.",
    );
  });

  it("reads letters, digits and dashes after a leading letter", () => {
    expect(parse("Un $epee-courte-v2 rôde.").names).toEqual(["epee-courte-v2"]);
  });

  it("never tokenizes amounts or mid-word triggers", () => {
    expect(parse("$5 and $5e-tools cost 10$environ, soit coût$x. $ \"q\"").names).toEqual([]);
    expect(parse("$\"unterminated").names).toEqual([]);
  });
});

describe("literal dollar text", () => {
  it("preserves escaped references alongside actual reference nodes", () => {
    const markdown = String.raw`\$Goblin, \$"Épée courte", $Goblin and $"Épée courte".`;
    const saved = parse(markdown);
    expect(saved.markdown).toBe(markdown);
    expect(parse(saved.markdown).names).toEqual(["Goblin", "Épée courte"]);
  });

  it("keeps an unaccepted typed reference as text after save and reopen", () => {
    const editor = createRoundTripEditor();
    try {
      editor.commands.insertContentAt(1, { type: "text", text: "$Goblin" });
      const saved = parse(editor.getMarkdown());
      expect(saved.names).toEqual([]);
      expect(saved.text).toBe("$Goblin");
    } finally {
      editor.destroy();
    }
  });

  it("preserves Markdown formatting and dollar signs inside code and URLs", () => {
    const markdown = '**\\$Goblin** and [\\$Goblin](https://example.com/$Goblin) and `$Goblin`.';
    expect(parse(markdown).markdown).toBe(markdown);
  });

  it("keeps literal quoted text from consuming the next quoted reference", () => {
    const markdown = String.raw`\$" followed by $"Épée courte".`;
    expect(parse(markdown).markdown).toBe(markdown);
    expect(parse(markdown).names).toEqual(["Épée courte"]);
  });
});

describe("reference token quoted form", () => {
  it("reads the names the plain grammar cannot carry", () => {
    const parsed = parse('$"3d6" $"Sac +1 (réserve)" $"Épée courte".');
    expect(parsed.names).toEqual(["3d6", "Sac +1 (réserve)", "Épée courte"]);
  });

  it("round-trips a name carrying quotes and a backslash", () => {
    const name = 'Épée "flamboyante" 5$ \\ réserve';
    const editor = createRoundTripEditor();
    try {
      editor.commands.setContent("", { contentType: "markdown" });
      editor.commands.insertContentAt(1, {
        type: "reference",
        attrs: { id: name, label: name },
      });
      const markdown = editor.getMarkdown();
      expect(markdown).toBe('$"Épée \\"flamboyante\\" 5$ \\\\ réserve"');
      expect(parse(markdown).names).toEqual([name]);
    } finally {
      editor.destroy();
    }
  });
});

describe("reference token trigger", () => {
  it("carries `$` as its trigger attribute, not the mention's default", () => {
    const editor = createRoundTripEditor();
    try {
      editor.commands.setContent("A $Goblin token.", { contentType: "markdown" });
      let trigger: unknown = undefined;
      editor.state.doc.descendants((node) => {
        if (node.type.name === "reference") trigger = node.attrs.mentionSuggestionChar;
      });
      expect(trigger).toBe("$");
    } finally {
      editor.destroy();
    }
  });

  it("replaces a deleted token with its own trigger, not the mention's", () => {
    const editor = createRoundTripEditor();
    try {
      editor.commands.setContent("A $Goblin token.", { contentType: "markdown" });
      let tokenEnd = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "reference") tokenEnd = pos + node.nodeSize;
      });
      editor.commands.setTextSelection(tokenEnd);
      editor.commands.keyboardShortcut("Backspace");
      // Backspace on the token reopens the suggestion with `$`; a `@`
      // would open the record-mention popup instead.
      expect(editor.getText()).toBe("A $ token.");
    } finally {
      editor.destroy();
    }
  });
});

describe("reference token separation", () => {
  const token = { type: "reference", attrs: { id: "Goblin", label: "Goblin" } };
  const text = (value: string) => ({ type: "text", text: value });

  /** Builds a document in the editor, as the DM would, and returns the
   * markdown it saves. */
  function savedBy(build: (editor: Editor) => void, from: string): string {
    const editor = createRoundTripEditor();
    try {
      editor.commands.setContent(from, { contentType: "markdown" });
      build(editor);
      return editor.getMarkdown();
    } finally {
      editor.destroy();
    }
  }

  it("separates a token inserted right before a word", () => {
    const markdown = savedBy((editor) => editor.commands.insertContentAt(1, token), "lair");
    expect(markdown).toBe("$Goblin lair");
    expect(parse(markdown).names).toEqual(["Goblin"]);
  });

  it("separates a token inserted right after a word", () => {
    const markdown = savedBy((editor) => editor.commands.insertContentAt(4, token), "abc");
    expect(markdown).toBe("abc $Goblin");
    expect(parse(markdown).names).toEqual(["Goblin"]);
  });

  it("separates a token from the letters of a deleted apostrophe", () => {
    // `$Goblin's` without its apostrophe is the token followed by "s":
    // saved bare, it would reload as a token named "Goblins".
    const markdown = savedBy(
      (editor) => editor.commands.deleteRange({ from: 2, to: 3 }),
      "$Goblin's",
    );
    expect(markdown).toBe("$Goblin s");
    expect(parse(markdown).names).toEqual(["Goblin"]);
  });

  it("separates letters typed against a token, on either side", () => {
    expect(savedBy((editor) => editor.commands.insertContentAt(2, text("5")), "$Goblin")).toBe(
      "$Goblin 5",
    );
    expect(savedBy((editor) => editor.commands.insertContentAt(1, text("abc")), "$Goblin")).toBe(
      "abc $Goblin",
    );
  });

  it("adds nothing where no merge is possible", () => {
    expect(savedBy((editor) => editor.commands.insertContentAt(2, text(".")), "$Goblin")).toBe(
      "$Goblin.",
    );
    // Two tokens side by side never merge: `$` ends the plain form.
    expect(savedBy((editor) => editor.commands.insertContentAt(2, token), "$Goblin")).toBe(
      "$Goblin$Goblin",
    );
  });

  it("leaves a marked neighbour alone: its delimiter already separates", () => {
    // A space there would change the markdown — and inherit the bold.
    const markdown = canonicalizeMarkdown(roundTrip("**abc**$Goblin and $Goblin**s**."));
    expect(markdown).toBe("**abc**$Goblin and $Goblin**s**.\n");
    expect(parse(markdown).names).toEqual(["Goblin", "Goblin"]);
  });

  it("leaves a quoted name alone on its right: its quote already ends it", () => {
    const markdown = canonicalizeMarkdown(roundTrip('$"Magic Missile"-based, $"Épée courte"5.'));
    expect(markdown).toBe('$"Magic Missile"-based, $"Épée courte"5.\n');
    expect(parse(markdown).names).toEqual(["Magic Missile", "Épée courte"]);
  });

  it("still separates a plain name from a dash-word that would merge", () => {
    const markdown = savedBy(
      (editor) => editor.commands.insertContentAt(2, text("-based")),
      "$Goblin",
    );
    expect(markdown).toBe("$Goblin -based");
    expect(parse(markdown).names).toEqual(["Goblin"]);
  });

  it("still separates a quoted name from the word before it", () => {
    // The trigger is what a preceding word swallows, whatever the form.
    const markdown = savedBy(
      (editor) => editor.commands.insertContentAt(1, text("abc")),
      '$"Magic Missile"',
    );
    expect(markdown).toBe('abc $"Magic Missile"');
    expect(parse(markdown).names).toEqual(["Magic Missile"]);
  });
});

describe("literal dollar text in context", () => {
  // Built by code: the tooling that writes this file halves backslashes.
  const BS = String.fromCharCode(92);
  const NL = String.fromCharCode(10);
  const escaped = (name: string) => BS + "$" + name;
  const text = (value: string) => ({ type: "text", text: value });
  const bold = (value: string) => ({
    type: "text",
    marks: [{ type: "bold" }],
    text: value,
  });
  const token = { type: "reference", attrs: { id: "Goblin", label: "Goblin" } };

  /** Builds a document in the editor, as the DM would, and returns the
   * markdown it saves. */
  function savedBy(build: (editor: Editor) => void, from = ""): string {
    const editor = createRoundTripEditor();
    try {
      editor.commands.setContent(from, { contentType: "markdown" });
      build(editor);
      return editor.getMarkdown();
    } finally {
      editor.destroy();
    }
  }

  it("leaves amounts and glued triggers bare", () => {
    const markdown = "$5, coût$x and abc$Goblin stay bare.";
    const parsed = parse(markdown);
    expect(parsed.markdown).toBe(markdown);
    expect(parsed.names).toEqual([]);
  });

  it("escapes a typed trigger, which reopens as the same text", () => {
    const markdown = savedBy((editor) =>
      editor.commands.insertContentAt(1, text("Costs $Goblin today.")),
    );
    expect(markdown).toBe("Costs " + escaped("Goblin") + " today.");
    const reopened = parse(markdown);
    expect(reopened.names).toEqual([]);
    expect(reopened.text).toBe("Costs $Goblin today.");
    expect(reopened.markdown).toBe(markdown);
  });

  it("escapes inside a mark without breaking the mark", () => {
    const markdown = savedBy((editor) =>
      editor.commands.insertContentAt(1, bold("see $Goblin.")),
    );
    expect(markdown).toBe("**see " + escaped("Goblin") + ".**");
    const reopened = parse(markdown);
    expect(reopened.names).toEqual([]);
    expect(reopened.markdown).toBe(markdown);
  });

  it("leaves code alone", () => {
    const inline = "`$Goblin` stays code.";
    expect(parse(inline).markdown).toBe(inline);
    const block = ["```", "$Goblin stays code.", "```"].join(NL);
    // A document ending in a block gains a closing blank line (the
    // corpus harness normalizes it the same way).
    expect(canonicalizeMarkdown(parse(block).markdown)).toBe(block + NL);
  });

  it("escapes a trigger right after a token, which stays a token", () => {
    const markdown = savedBy((editor) =>
      editor.commands.insertContentAt(1, [token, text("$Orc lair.")]),
    );
    expect(markdown).toBe("$Goblin" + escaped("Orc") + " lair.");
    const reopened = parse(markdown);
    expect(reopened.names).toEqual(["Goblin"]);
    expect(reopened.markdown).toBe(markdown);
  });

  it("escapes a trigger right after a marked neighbour", () => {
    const markdown = savedBy((editor) =>
      editor.commands.insertContentAt(1, [bold("abc"), text("$Goblin lair.")]),
    );
    expect(markdown).toBe("**abc**" + escaped("Goblin") + " lair.");
    const reopened = parse(markdown);
    expect(reopened.names).toEqual([]);
    expect(reopened.markdown).toBe(markdown);
  });

  it("keeps the escape in headings and list items", () => {
    for (const markdown of ["## " + escaped("Goblin") + " lair", "- " + escaped("Goblin") + " lair"]) {
      const parsed = parse(markdown);
      expect(parsed.names).toEqual([]);
      expect(canonicalizeMarkdown(parsed.markdown)).toBe(markdown + NL);
    }
  });

  it("keeps a private-use character of the text, even the marker itself", () => {
    // The two private-use characters the serializer uses as its marker.
    const marker = String.fromCharCode(0xe000) + String.fromCharCode(0xe001);
    const markdown = savedBy((editor) =>
      editor.commands.insertContentAt(1, text(marker + " then $Goblin.")),
    );
    expect(markdown).toBe(marker + " then " + escaped("Goblin") + ".");
    const reopened = parse(markdown);
    expect(reopened.names).toEqual([]);
    expect(reopened.text).toBe(marker + " then $Goblin.");
  });

  it("leaves an unterminated quoted trigger bare: it already reads as text", () => {
    const markdown = savedBy((editor) =>
      editor.commands.insertContentAt(1, text('$"unterminated stays.')),
    );
    expect(markdown).toBe('$"unterminated stays.');
    expect(parse(markdown).names).toEqual([]);
  });
});
