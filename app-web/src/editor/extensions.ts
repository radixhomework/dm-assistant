import { type AnyExtension } from "@tiptap/core";
import type { CalendarSettings } from "@dm/schemas";
import { AssetImage } from "./asset-image.js";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { AttentionPoint, DevelopBlock, ParaphraseBlock } from "./typed-blocks.js";
import { CalendarDateNode } from "./date-node.js";
import { DiceNode } from "./dice-node.js";
import { RecordMention } from "./mention-node.js";
import { mentionSuggestion } from "./mention-suggestion.js";
import { ReferenceMarkdown, ReferenceToken } from "./reference-node.js";
import { referenceSuggestion } from "./reference-suggestion.js";
import { GapMarkerHighlight } from "./gap-marker-decoration.js";

/** What the mounted editor hands the extension set beyond itself. */
export type ExtensionOptions = {
  /** The world calendar definition, read when a rule needs it — a
   * getter, because the definition may arrive after the editor mounts.
   * Omitted (the headless harness), the date shortcut uses no calendar. */
  calendar?: () => CalendarSettings | null;
};

/**
 * The single source of truth for the editor's extension set: the mounted
 * ProseEditor and the headless round-trip harness share this exact
 * configuration, so the suite validates the editor the DM actually uses.
 * The options only feed the rules that read a calendar.
 */
export function buildExtensions(options: ExtensionOptions = {}): AnyExtension[] {
  return [
    ReferenceMarkdown,
    StarterKit.configure({
      // No silent autolinking: emails stay plain text (the mention word-start
      // rule already keeps them out of mentions); markdown autolinks <url>
      // still parse through the link node.
      link: { autolink: false },
    }),
    Table,
    TableRow,
    TableCell,
    TableHeader,
    AssetImage,
    AttentionPoint,
    RecordMention.configure({ suggestion: mentionSuggestion }),
    ReferenceToken.configure({ suggestion: referenceSuggestion }),
    ParaphraseBlock,
    DevelopBlock,
    DiceNode,
    CalendarDateNode.configure({ calendar: options.calendar ?? null }),
    GapMarkerHighlight,
  ];
}
