import { ReactRenderer } from "@tiptap/react";
import type {
  SuggestionKeyDownProps,
  SuggestionOptions,
  SuggestionProps,
} from "@tiptap/suggestion";
import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchExternalRefs, type ExternalRefView } from "../api/external-refs.js";
import { fold } from "../components/ref-grouping.js";

type RefCandidate = ExternalRefView;

export type RefListHandle = {
  onKeyDown: (event: KeyboardEvent) => boolean;
};

export const RefList = forwardRef<RefListHandle, { readonly items: RefCandidate[]; readonly command: (item: RefCandidate) => void }>(
  function RefList(props, ref) {
    const { t } = useTranslation();
    const [selectedIndex, setSelectedIndex] = useState(0);

    useEffect(() => {
      setSelectedIndex(0);
    }, [props.items]);

    useImperativeHandle(ref, () => ({
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === "ArrowUp") {
          setSelectedIndex((index) => (index + props.items.length - 1) % props.items.length);
          return true;
        }
        if (event.key === "ArrowDown") {
          setSelectedIndex((index) => (index + 1) % props.items.length);
          return true;
        }
        if (event.key === "Enter") {
          const item = props.items[selectedIndex];
          if (item) props.command(item);
          return item !== undefined;
        }
        return false;
      },
    }));

    if (props.items.length === 0) {
      return (
        <div className="mention-list">
          <p className="text-muted">{t("editor.referenceNoResults")}</p>
        </div>
      );
    }

    return (
      <div className="mention-list">
        {props.items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            className={index === selectedIndex ? "mention-list-item selected" : "mention-list-item"}
            onClick={() => props.command(item)}
          >
            <span className="font-display">${item.name}</span>
            <span className="text-muted text-sm">{item.sourceName} · {item.kind}</span>
          </button>
        ))}
      </div>
    );
  },
);

/**
 * Suggestion config for the `$` reference token (external-references
 * spec): items come from the DM-wide read (GET /api/external-refs),
 * filtered client-side with the shared accent-folding helper — the
 * same promise as the backend's unaccent matching. Keyboard: arrows
 * navigate, Enter inserts the token node, Escape dismisses.
 */
export const referenceSuggestion: Omit<SuggestionOptions<RefCandidate>, "editor"> = {
  char: "$",
  debounce: 200,
  items: async ({ query }) => {
    const all = await fetchExternalRefs();
    const needle = fold(query.trim());
    if (needle === "") return all;
    return all.filter((entry) => fold(entry.name).includes(needle));
  },
  command: ({ editor, range, props }) => {
    editor
      .chain()
      .focus()
      .insertContentAt(range, [
        { type: "reference", attrs: { id: props.name, label: props.name } },
        { type: "text", text: " " },
      ])
      .run();
  },
  render() {
    let renderer: ReactRenderer | null = null;

    const position = (clientRect: DOMRect | null | undefined) => {
      if (!renderer?.element || !clientRect) return;
      const element = renderer.element as HTMLElement;
      element.style.left = `${clientRect.left}px`;
      element.style.top = `${clientRect.bottom + 4}px`;
    };

    return {
      onBeforeStart: (props: SuggestionProps<RefCandidate>) => {
        renderer = new ReactRenderer(RefList, {
          props,
          editor: props.editor,
        });
        const element = renderer.element as HTMLElement;
        element.style.position = "fixed";
        document.body.appendChild(element);
        position(props.clientRect?.());
      },
      onBeforeUpdate: (props: SuggestionProps<RefCandidate>) => {
        renderer?.updateProps(props);
      },
      onStart: (props: SuggestionProps<RefCandidate>) => {
        position(props.clientRect?.());
      },
      onUpdate: (props: SuggestionProps<RefCandidate>) => {
        renderer?.updateProps(props);
        position(props.clientRect?.());
      },
      onKeyDown: (props: SuggestionKeyDownProps) => {
        if (props.event.key === "Escape") {
          renderer?.destroy();
          renderer = null;
          return true;
        }
        const handle = renderer?.ref as RefListHandle | undefined;
        return handle?.onKeyDown?.(props.event) ?? false;
      },
      onExit: () => {
        renderer?.destroy();
        renderer = null;
      },
    };
  },
};
