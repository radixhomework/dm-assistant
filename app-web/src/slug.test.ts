import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { act } from "react";
import { slugify, useSlugAutoFill } from "./slug.js";

describe("slugify", () => {
  it("folds diacritics and lowercases", () => {
    expect(slugify("École de Magie")).toBe("ecole-de-magie");
    expect(slugify("Forêt ancienne")).toBe("foret-ancienne");
  });

  it("collapses non-alphanumeric runs and trims hyphens", () => {
    expect(slugify("  La Cité -- d'Or!  ")).toBe("la-cite-d-or");
    expect(slugify("---")).toBe("");
  });
});

describe("useSlugAutoFill", () => {
  it("pre-fills the slug from the title", () => {
    const { result } = renderHook(() => useSlugAutoFill());
    act(() => result.current.onTitleChange("Tour de Garde"));
    expect(result.current.title).toBe("Tour de Garde");
    expect(result.current.slug).toBe("tour-de-garde");
  });

  it("pauses auto-fill after a manual slug edit", () => {
    const { result } = renderHook(() => useSlugAutoFill());
    act(() => result.current.onTitleChange("Tour de Garde"));
    act(() => result.current.onSlugChange("ma-tour"));
    act(() => result.current.onTitleChange("Tour de Garde II"));
    expect(result.current.slug).toBe("ma-tour");
  });

  it("pre-fills a hierarchy slug with its type prefix", () => {
    const { result } = renderHook(() => useSlugAutoFill("chapter"));
    act(() => result.current.onTitleChange("La Chute"));
    expect(result.current.slug).toBe("chapter-la-chute");
    // Editing the slug back to the prefixed derived form resumes auto-fill.
    act(() => result.current.onSlugChange("ma-chute"));
    act(() => result.current.onTitleChange("La Chute II"));
    expect(result.current.slug).toBe("ma-chute");
    act(() => result.current.onSlugChange("chapter-la-chute-ii"));
    act(() => result.current.onTitleChange("La Chute III"));
    expect(result.current.slug).toBe("chapter-la-chute-iii");
  });

  it("leaves the slug of another type bare", () => {
    const { result } = renderHook(() => useSlugAutoFill("places"));
    act(() => result.current.onTitleChange("La Chute"));
    expect(result.current.slug).toBe("la-chute");
  });

  it("clears both fields on reset", () => {
    const { result } = renderHook(() => useSlugAutoFill());
    act(() => result.current.onTitleChange("Tour de Garde"));
    act(() => result.current.reset());
    expect(result.current.title).toBe("");
    expect(result.current.slug).toBe("");
  });

  it("resumes auto-fill when the slug is edited back to the derived form", () => {
    const { result } = renderHook(() => useSlugAutoFill());
    act(() => result.current.onTitleChange("Tour de Garde"));
    act(() => result.current.onSlugChange("tour-de-garde"));
    act(() => result.current.onTitleChange("Tour de Garde II"));
    expect(result.current.slug).toBe("tour-de-garde-ii");
  });
});
