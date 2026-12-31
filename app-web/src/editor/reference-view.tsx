import { useQuery } from "@tanstack/react-query";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Fragment } from "react";
import { fetchExternalRefs } from "../api/external-refs.js";
import { fold } from "../components/ref-grouping.js";

/**
 * Reading view of a `$name` reference token: resolves every enabled
 * entry matching the name (accent/case-insensitive exact match — the
 * catalogue is the single source of truth, GOVERNANCE §4 links-only)
 * and renders the links WITHOUT the `$` marker, as mentions drop `@`.
 * One match reads as the bare name; several matches each carry their
 * source label and are separated, so identical names stay tellable
 * apart. Nothing happens on hover (DM decision): no tooltip — the
 * visible text carries everything.
 *
 * No match marks the token with its `$name` and the dead-link style
 * (the dead-mention philosophy: visible, never a dead URL, never
 * invented content) — but only once the catalogue has answered. While
 * it loads, or if it fails, the token reads as its bare name: an
 * unanswered question is not a dead reference. The editable editor
 * shows the name alone — no `$` (issue #33): the trigger is a way to
 * type the token, not part of its name, and the chip's style tells the
 * token apart from the prose, as a record mention's style does.
 */
export function ReferenceTokenView(props: Readonly<NodeViewProps>) {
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
        {name}
      </NodeViewWrapper>
    );
  }

  if (matches.length === 0) {
    const answered = catalogue.data !== undefined;
    return (
      <NodeViewWrapper
        as="span"
        data-type="reference"
        data-name={name}
        className={answered ? "reference-token dead-link" : "reference-token"}
      >
        {answered ? `$${name}` : name}
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper as="span" data-type="reference" data-name={name} className="reference-token">
      {matches.map((entry, index) => (
        <Fragment key={entry.id}>
          {index > 0 && <span className="reference-token-separator text-muted"> · </span>}
          <a
            href={entry.url}
            target="_blank"
            rel="noopener"
            className="reference-token-link"
          >
            {entry.name}
          </a>
          {matches.length > 1 && (
            <span className="reference-token-source text-xs text-muted">
              {" "}
              ({entry.sourceName})
            </span>
          )}
        </Fragment>
      ))}
    </NodeViewWrapper>
  );
}
