import { useMemo } from "react";
import { useTranslation } from "react-i18next";

/**
 * A comparator for displayed labels: a pick list without an intrinsic
 * order reads alphabetically in the UI language, accents folded
 * ("Élémentaire" sorts as "elementaire") and digits numerically. The
 * comparison runs on the translated label, never on the stored key.
 */
export function compareLabels(
  language: string | undefined,
): (a: string, b: string) => number {
  const collator = new Intl.Collator(language?.startsWith("fr") ? "fr" : "en", {
    sensitivity: "base",
    numeric: true,
  });
  return (a, b) => collator.compare(a, b);
}

/** `compareLabels` bound to the active UI language: a language change
 * returns a new comparator, so the sorted selects re-render. */
export function useLabelCompare(): (a: string, b: string) => number {
  const { i18n } = useTranslation();
  const language = i18n.language;
  return useMemo(() => compareLabels(language), [language]);
}
