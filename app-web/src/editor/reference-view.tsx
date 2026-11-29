import { useQuery } from "@tanstack/react-query";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useTranslation } from "react-i18next";
import { fetchExternalRefs } from "../api/external-refs.js";
import { fold } from "../components/ref-grouping.js";

/**
 * Reading view of a `$name` reference token: resolves every enabled
 * entry matching the name (accent/case-insensitive exact match — the
 * catalogue is the single source of truth, GOVERNANCE §4 links-only)
 * and renders them as source-labeled inline links, mirroring the sheet
 * badges. No match — deleted, renamed, or disabled source — renders
 * plain marked text (dead-mention philosophy): visible, never a dead
 * URL, never invented content. In the editable editor the token shows
 * its `$name` form; the reading view shows the links.
 */
export function ReferenceTokenView(props: Readonly<NodeViewProps>) {
  const { t } = useTranslation();
  const name = String(props.node.attrs.id ?? "");
  const catalogue = useQuery({
    queryKey: ["external-refs"],
    queryFn: () => fetchExternalRefs(),
  });

  const matches = (catalogue.data ?? []).filter(
    (entry) => fold(entry.name) === fold(name),
  );

  if (props.editor.isEditable) {
    return (
      <NodeViewWrapper as="span" data-type="reference" data-name={name} className="reference-token">
        ${name}
      </NodeViewWrapper>
    );
  }

  if (matches.length === 0) {
    return (
      <NodeViewWrapper
        as="span"
        data-type="reference"
        data-name={name}
        className="reference-token dead-link"
        title={t("record.referenceUnavailable")}
      >
        ${name}
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper as="span" data-type="reference" data-name={name} className="reference-token">
      {/* Reading mode drops the $ marker (like mentions drop @): the
       * resolved name reads as prose; each match is a real anchor —
       * the browser opens it in a new tab (noopener). The hover tooltip
       * carries our own catalogue metadata (source · kind), never the
       * linked site's content (GOVERNANCE §4: we link, we don't copy). */}
      {matches.map((entry) => (
        <a
          key={entry.id}
          href={entry.url}
          target="_blank"
          rel="noopener"
          title={`${entry.sourceName} · ${entry.kind}`}
          className="reference-token-link"
        >
          {entry.name}
        </a>
      ))}
    </NodeViewWrapper>
  );
}
