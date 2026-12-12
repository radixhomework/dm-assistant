/** Tokenizers shared by the editor and record asset validation. */
export const typedBlockNames = ["attention", "paraphrase", "develop"] as const;
export type TypedBlockName = (typeof typedBlockNames)[number];

export function typedBlockTokenizer(name: TypedBlockName) {
  const pattern = new RegExp(String.raw`^:::${name}[\t]*\n([\s\S]*?)\n:::[\t]*(?:\n|$)`);
  return {
    name,
    level: "block" as const,
    start: `:::${name}`,
    tokenize<T>(src: string, _tokens: unknown[], lexer: { blockTokens: (src: string) => T[] }) {
      const open = pattern.exec(src);
      if (!open) return undefined;
      return {
        type: name,
        raw: open[0],
        text: open[1],
        tokens: lexer.blockTokens(open[1]!),
      };
    },
  };
}

const PLAIN_TOKEN = /^\$(\p{L}[\p{L}\p{N}-]*)/u;

/** Quoted body: anything but a raw quote or a lone backslash. */
export const QUOTED_BODY = /^"((?:[^"\\]|\\.)*)"/;

export function unescapeReferenceName(body: string): string {
  return body.replace(/\\(.)/g, "$1");
}

export const referenceTokenizer = {
  name: "reference",
  level: "inline" as const,
  start(src: string): number {
    // `$` followed by a quote (quoted form) or a letter (plain form).
    const match = /\$(?="|\p{L})/u.exec(src);
    return match === null ? -1 : match.index;
  },
  tokenize(
    src: string,
    tokens: Array<{ type?: string; text?: string }> = [],
  ) {
    if (!src.startsWith("$")) return undefined;
    // Word-start rule, enforced at tokenization: marked advances one
    // character at a time through plain text, so the character before
    // the trigger lives at the end of the last text token — a letter
    // or digit there keeps the whole thing as text.
    const last = tokens.at(-1);
    if (last?.type === "text" && /[\p{L}\p{N}]$/u.test(last.text ?? "")) {
      return undefined;
    }
    const quoted = QUOTED_BODY.exec(src.slice(1));
    if (quoted) {
      return {
        type: "reference",
        raw: `$"${quoted[1]}"`,
        text: quoted[1],
        name: unescapeReferenceName(quoted[1]),
      };
    }
    const plain = PLAIN_TOKEN.exec(src);
    if (plain) {
      return {
        type: "reference",
        raw: plain[0],
        text: plain[0],
        name: plain[1],
      };
    }
    return undefined;
  },
};
