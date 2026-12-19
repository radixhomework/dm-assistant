import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTables, testDb } from "../testing/test-db.js";
import { EntitiesService } from "./entities.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";
import { TagsController } from "./tags.controller.js";
import { TagsService } from "./tags.service.js";

describe("TagsController", () => {
  let inventory: ReturnType<typeof vi.fn>;
  let controller: TagsController;

  beforeEach(() => {
    // The query lives in the service: the adapter only forwards.
    inventory = vi.fn(async () => []);
    controller = new TagsController({ inventory } as unknown as TagsService);
  });

  it("reads the inventory through the service", async () => {
    inventory.mockResolvedValue([{ tag: "voyage", count: 1 }]);
    expect(await controller.inventory()).toEqual([{ tag: "voyage", count: 1 }]);
    expect(inventory).toHaveBeenCalledTimes(1);
  });
});

describe("TagsService.inventory (database)", () => {
  const entitiesService = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );
  const controller = new TagsService(testDb);

  beforeAll(resetTables);
  beforeEach(resetTables);

  it("counts records per tag, not tag occurrences", async () => {
    // Tag normalization lands in round 2 — the API accepts duplicates
    // today, and the inventory must still count the RECORD once.
    await entitiesService.create({
      slug: "dup-tags",
      title: "Dupliqué",
      type: "places",
      perimeter: "world",
      tags: ["voyage", "voyage", "carte"],
      fields: {},
    });
    await entitiesService.create({
      slug: "one-tag",
      title: "Simple",
      type: "places",
      perimeter: "world",
      tags: ["voyage"],
      fields: {},
    });

    const inventory = await controller.inventory();
    expect(inventory).toEqual([
      { tag: "carte", count: 1 },
      { tag: "voyage", count: 2 },
    ]);
  });

  it("orders the inventory alphabetically", async () => {
    await entitiesService.create({
      slug: "tagged",
      title: "Taguée",
      type: "places",
      perimeter: "world",
      tags: ["zeta", "alpha"],
      fields: {},
    });

    const inventory = await controller.inventory();
    expect(inventory.map((entry) => entry.tag)).toEqual(["alpha", "zeta"]);
  });
});
