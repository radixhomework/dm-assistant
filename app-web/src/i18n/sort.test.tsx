import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { compareLabels, useLabelCompare } from "./sort.js";
import i18n from "./index.js";

afterEach(() => {
  cleanup();
  void i18n.changeLanguage("en");
});

describe("compareLabels", () => {
  it("sorts French labels alphabetically, accents folded", () => {
    const sorted = ["Limule", "Élémentaire", "Bête", "Fée", "Géant"].sort(
      compareLabels("fr"),
    );
    expect(sorted).toEqual(["Bête", "Élémentaire", "Fée", "Géant", "Limule"]);
  });

  it("sorts English labels without the French fold", () => {
    const sorted = ["Ooze", "Elemental", "Beast", "Fey", "Giant"].sort(
      compareLabels("en"),
    );
    expect(sorted).toEqual(["Beast", "Elemental", "Fey", "Giant", "Ooze"]);
  });

  it("orders numbers numerically", () => {
    expect(["10", "2", "1"].sort(compareLabels("en"))).toEqual(["1", "2", "10"]);
  });
});

describe("useLabelCompare", () => {
  it("returns a new comparator when the UI language changes", async () => {
    const seen: Array<(a: string, b: string) => number> = [];
    const Probe = () => {
      const compare = useLabelCompare();
      seen.push(compare);
      return null;
    };
    render(<Probe />);
    const english = seen.at(-1)!;
    expect(english("Dragon", "Elemental")).toBeLessThan(0);
    await i18n.changeLanguage("fr");
    const french = seen.at(-1)!;
    expect(french).not.toBe(english);
    // The accent folds: "Élémentaire" still sorts after "Dragon".
    expect(french("Élémentaire", "Dragon")).toBeGreaterThan(0);
  });
});
