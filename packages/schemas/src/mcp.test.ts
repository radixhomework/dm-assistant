import { describe, expect, it } from "vitest";
import {
  annotationMessageSchema,
  createMcpTokenSchema,
  MCP_TOKEN_DEFAULT_LIFETIME_DAYS,
  mcpTokenScopeSchema,
  mcpToolInputs,
  PROPOSAL_CONTENT_MAX_BYTES,
  proposalContentSchema,
  scopeAllows,
  scopeLevel,
} from "./index.js";

describe("MCP token scope ladder", () => {
  it("orders the three levels cumulatively", () => {
    expect(scopeLevel("read")).toBeLessThan(scopeLevel("annotate"));
    expect(scopeLevel("annotate")).toBeLessThan(scopeLevel("propose"));
  });

  it("lets a token reach the tools of its level and below only", () => {
    expect(scopeAllows("read", "read")).toBe(true);
    expect(scopeAllows("read", "annotate")).toBe(false);
    expect(scopeAllows("annotate", "annotate")).toBe(true);
    expect(scopeAllows("annotate", "propose")).toBe(false);
    expect(scopeAllows("propose", "read")).toBe(true);
    expect(scopeAllows("propose", "propose")).toBe(true);
  });

  it("refuses a scope outside the ladder", () => {
    expect(mcpTokenScopeSchema.safeParse("admin").success).toBe(false);
  });
});

describe("createMcpTokenSchema", () => {
  it("accepts a trimmed name, a scope and a lifetime", () => {
    expect(
      createMcpTokenSchema.parse({ name: "  claude ", scope: "read", lifetimeDays: 30 }),
    ).toEqual({ name: "claude", scope: "read", lifetimeDays: 30 });
  });

  it("bounds the lifetime to 1–365 whole days and requires it", () => {
    for (const lifetimeDays of [0, -1, 366, 7.5, NaN, "30"]) {
      expect(
        createMcpTokenSchema.safeParse({ name: "claude", scope: "read", lifetimeDays }).success,
      ).toBe(false);
    }
    expect(
      createMcpTokenSchema.safeParse({ name: "claude", scope: "read" }).success,
    ).toBe(false);
    for (const lifetimeDays of [1, 365]) {
      expect(
        createMcpTokenSchema.safeParse({ name: "claude", scope: "read", lifetimeDays }).success,
      ).toBe(true);
    }
  });

  it("proposes a default lifetime inside the bounds", () => {
    expect(MCP_TOKEN_DEFAULT_LIFETIME_DAYS).toBeGreaterThanOrEqual(1);
    expect(MCP_TOKEN_DEFAULT_LIFETIME_DAYS).toBeLessThanOrEqual(365);
  });

  it("refuses an empty name, a name over 80 characters and a missing scope", () => {
    expect(createMcpTokenSchema.safeParse({ name: "   ", scope: "read" }).success).toBe(false);
    expect(
      createMcpTokenSchema.safeParse({ name: "x".repeat(81), scope: "read" }).success,
    ).toBe(false);
    expect(createMcpTokenSchema.safeParse({ name: "claude" }).success).toBe(false);
  });
});

describe("proposalContentSchema", () => {
  it("accepts a partial change — a field value alone", () => {
    expect(
      proposalContentSchema.parse({ fields: { population: "12 000" } }),
    ).toEqual({ fields: { population: "12 000" } });
  });

  it("refuses an empty content", () => {
    expect(proposalContentSchema.safeParse({}).success).toBe(false);
  });

  it("refuses a content above the size cap", () => {
    const oversized = { fields: { note: "x".repeat(PROPOSAL_CONTENT_MAX_BYTES) } };
    expect(proposalContentSchema.safeParse(oversized).success).toBe(false);
  });

  it("keeps only the edit form's keys", () => {
    expect(proposalContentSchema.parse({ slug: "other", title: "New" })).toEqual({
      title: "New",
    });
  });
});

describe("annotationMessageSchema", () => {
  it("refuses a blank message and one over 4000 characters", () => {
    expect(annotationMessageSchema.safeParse("  ").success).toBe(false);
    expect(annotationMessageSchema.safeParse("x".repeat(4001)).success).toBe(false);
    expect(annotationMessageSchema.safeParse(" a flag ").success).toBe(true);
  });
});

describe("mcpToolInputs", () => {
  it("names exactly the seven tools", () => {
    expect(Object.keys(mcpToolInputs).sort()).toEqual(
      [
        "annotate",
        "get_record",
        "list_missing",
        "list_tags",
        "list_type",
        "propose_modification",
        "search_records",
      ].sort(),
    );
  });

  it("search_records requires a non-empty query", () => {
    expect(mcpToolInputs.search_records.safeParse({ query: "" }).success).toBe(false);
    expect(
      mcpToolInputs.search_records.safeParse({ query: "école", type: "places" }).success,
    ).toBe(true);
  });

  it("the record tools require a slug", () => {
    expect(mcpToolInputs.get_record.safeParse({ slug: "Bad Slug" }).success).toBe(false);
    expect(mcpToolInputs.list_type.safeParse({}).success).toBe(false);
  });

  it("propose_modification requires a justification", () => {
    expect(
      mcpToolInputs.propose_modification.safeParse({
        slug: "waterdeep",
        content: { title: "New" },
        justification: " ",
      }).success,
    ).toBe(false);
  });
});
