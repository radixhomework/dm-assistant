import { describe, expect, it } from "vitest";
import type { Type } from "@nestjs/common";
import { EntitiesModule } from "../entities/entities.module.js";
import { McpModule } from "../mcp/mcp.module.js";
import { RecordReviewController, ReviewController } from "./review.controller.js";
import { ReviewModule } from "./review.module.js";
import { ReviewService } from "./review.service.js";

/** What a module's `imports` may hold: a class, or a dynamic module. */
type Imported = Type<unknown> | { module: Type<unknown>; imports?: unknown[] };

function isDynamicModule(item: unknown): item is { module: Type<unknown>; imports?: unknown[] } {
  return typeof item === "object" && item !== null && "module" in item;
}

/** The modules a module imports, and those of the dynamic ones among them. */
function importsOf(module: Type<unknown>): Type<unknown>[] {
  const imported = (Reflect.getMetadata("imports", module) ?? []) as Imported[];
  const classes: Type<unknown>[] = [];
  for (const item of imported) {
    const target = isDynamicModule(item) ? item.module : item;
    if (typeof target !== "function") continue;
    classes.push(target);
    if (isDynamicModule(item)) {
      for (const inner of item.imports ?? []) {
        if (typeof inner === "function") classes.push(inner as Type<unknown>);
      }
    }
  }
  return classes;
}

/** Every module reachable from `from` through the `imports` metadata. */
function reachableFrom(from: Type<unknown>): Set<Type<unknown>> {
  const seen = new Set<Type<unknown>>();
  const visit = (module: Type<unknown>): void => {
    if (seen.has(module)) return;
    seen.add(module);
    for (const imported of importsOf(module)) visit(imported);
  };
  visit(from);
  return seen;
}

function providersOf(module: Type<unknown>): unknown[] {
  return (Reflect.getMetadata("providers", module) ?? []) as unknown[];
}

/**
 * The module-graph half of the double lock (ARCHITECTURE §4, §7): the
 * review is where a proposal becomes a record write, and nothing the
 * MCP adapter imports may reach it. The closed-list tests of
 * `mcp.controller.spec.ts` hold the other half — the tools themselves.
 */
describe("ReviewModule and the module graph", () => {
  it("is wired as the review: the save path in, the two controllers and the service", () => {
    expect(importsOf(ReviewModule)).toEqual([EntitiesModule]);
    expect(Reflect.getMetadata("controllers", ReviewModule)).toEqual([
      ReviewController,
      RecordReviewController,
    ]);
    expect(providersOf(ReviewModule)).toEqual([ReviewService]);
  });

  it("is unreachable from everything the MCP adapter imports", () => {
    const reach = reachableFrom(McpModule);
    expect(reach.has(ReviewModule)).toBe(false);
    for (const module of reach) {
      expect(providersOf(module)).not.toContain(ReviewService);
      expect(Reflect.getMetadata("controllers", module) ?? []).not.toContain(ReviewController);
    }
  });

  it("reaches the review once it is imported — the guard above can fail", () => {
    // The walk does see a module once something imports it: a module
    // importing ReviewModule is caught, so the assertion is not vacuous.
    class Drifting {}
    Reflect.defineMetadata("imports", [ReviewModule], Drifting);
    expect(reachableFrom(Drifting).has(ReviewModule)).toBe(true);
    expect(reachableFrom(McpModule).has(EntitiesModule)).toBe(true);
  });
});
