import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { templateSchemaOf, templateSchemas, templateTypes } from "./registry.js";
import { abilityModifier, statisticsSchema } from "./statistics.js";
import { calendarDateSchema, moneySchema, recurrenceSchema } from "./vocabulary.js";
import { events } from "./world/events.js";

// ---------------------------------------------------------------------------
// Registry coverage — the visible label→key mapping for DM review
// ---------------------------------------------------------------------------

const expectedKeys: Record<string, { fields: string[]; references: string[] }> = {
  "characters-and-entities": {
    fields: ["illustration", "gender", "physical_traits", "statistics", "traits", "actions", "bonus_actions", "reactions", "legendary_actions", "public_description", "private_description"],
    references: ["origins", "species", "classes", "languages", "characters", "beliefs", "organizations", "knowledge", "works"],
  },
  places: {
    fields: ["illustration", "place_type", "population", "public_description", "private_description"],
    references: ["leaders", "nations", "characters", "events"],
  },
  organizations: {
    fields: ["illustration", "member_count", "public_description", "private_description"],
    references: ["headquarters", "leaders", "characters", "organizations", "events"],
  },
  monsters: {
    fields: ["illustration", "statistics", "traits", "actions", "bonus_actions", "reactions", "legendary_actions", "public_description", "private_description"],
    references: ["languages", "treasure_types"],
  },
  nations: {
    fields: ["illustration", "population", "political_system", "public_description", "private_description"],
    references: ["capital", "geography", "beliefs", "works", "knowledge", "languages", "characters", "organizations", "events"],
  },
  "natural-landmarks": {
    fields: ["illustration", "public_description", "private_description"],
    references: ["nations"],
  },
  works: {
    fields: ["illustration", "public_description", "private_description"],
    references: ["origin", "events", "characters", "organizations"],
  },
  events: {
    fields: ["illustration", "start", "end", "recurrence", "public_description", "private_description"],
    references: ["origin", "geography", "characters", "events"],
  },
  "equipment-and-items": {
    fields: ["illustration", "value", "weight", "size", "rarity", "level", "public_description", "characteristics", "commerce", "private_description"],
    references: [],
  },
  "beliefs-myths-and-customs": {
    fields: ["illustration", "follower_count", "public_description", "private_description"],
    references: ["origin", "events", "characters", "organizations", "beliefs"],
  },
  "knowledge-and-technologies": {
    fields: ["illustration", "public_description", "private_description"],
    references: ["origin", "events", "places", "characters", "knowledge", "nations", "beliefs"],
  },
  "game-rules": {
    fields: ["public_description"],
    references: [],
  },
  campaign: { fields: ["illustration", "pitch", "dm_summary"], references: [] },
  chapter: { fields: ["illustration", "dm_summary", "order"], references: ["campaign"] },
  scene: {
    fields: ["illustration", "dm_summary", "running_notes", "play_status", "order"],
    references: ["chapter"],
  },
  classes: { fields: ["pitch", "public_description", "private_description"], references: [] },
  species: { fields: ["pitch", "public_description", "private_description"], references: [] },
  conditions: { fields: ["pitch", "public_description", "private_description"], references: [] },
  fauna: { fields: ["pitch", "statistics", "public_description", "private_description"], references: [] },
  flora: { fields: ["pitch", "statistics", "public_description", "private_description"], references: [] },
  languages: { fields: ["pitch", "public_description", "private_description"], references: [] },
  "damage-types": { fields: ["pitch", "public_description", "private_description"], references: [] },
  "treasure-types": { fields: ["pitch", "public_description", "private_description"], references: [] },
};

describe("template registry coverage", () => {
  it("covers exactly the 15 templates and 8 catalogs", () => {
    expect(templateTypes).toHaveLength(23);
    expect(templateTypes.sort()).toEqual(Object.keys(expectedKeys).sort());
  });

  it("declares exactly the reviewed field keys for each template", () => {
    for (const [type, expected] of Object.entries(expectedKeys)) {
      const schema = templateSchemas[type as keyof typeof templateSchemas];
      const shape = (schema.fields as unknown as { shape: Record<string, unknown> }).shape;
      expect(Object.keys(shape).sort(), `${type} fields`).toEqual([...expected.fields].sort());
      expect(Object.keys(schema.references).sort(), `${type} references`).toEqual([...expected.references].sort());
    }
  });

  it("returns undefined for an unregistered type", () => {
    expect(templateSchemaOf("no-such-type")).toBeUndefined();
  });

  it("maps every template file to a registry entry", () => {
    const templatesDir = join(__dirname, "../../../../templates");
    const files: string[] = [];
    for (const dir of ["world", "campaign", "catalogs"]) {
      const base = join(templatesDir, dir);
      if (!existsSync(base)) continue;
      for (const entry of readdirSync(base, { recursive: true })) {
        const name = String(entry);
        if (name.endsWith(".md")) files.push(name.replace(/\.md$/, "").split(/[\\/]/).pop()!);
      }
    }
    expect(files).toHaveLength(23);
    for (const name of files) {
      expect(templateSchemas[name as keyof typeof templateSchemas], `${name} registered`).toBeDefined();
    }
  });

  it("declares the reviewed targets for reference fields", () => {
    expect(templateSchemas.places.references.leaders).toEqual({
      targets: ["characters-and-entities"],
      cardinality: "many",
    });
    expect(templateSchemas.chapter.references.campaign).toEqual({
      targets: ["campaign"],
      cardinality: "one",
    });
    expect(templateSchemas.scene.references.chapter).toEqual({
      targets: ["chapter"],
      cardinality: "one",
    });
    // Multi-target references: origin and geography span places, nations
    // and natural landmarks.
    expect(templateSchemas.works.references.origin).toEqual({
      targets: ["places", "nations", "natural-landmarks"],
      cardinality: "one",
    });
    expect(templateSchemas["characters-and-entities"].references.origins).toEqual({
      targets: ["places", "nations", "natural-landmarks"],
      cardinality: "many",
    });
  });
});

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

describe("field-type vocabulary", () => {
  it("validates money with its currency", () => {
    expect(moneySchema.safeParse({ amount: 12.5, currency: "gp" }).success).toBe(true);
    expect(moneySchema.safeParse({ amount: 3, currency: "gold" }).success).toBe(false);
    expect(moneySchema.safeParse({ amount: "3", currency: "gp" }).success).toBe(false);
  });

  it("accepts partial calendar dates in the right granularity", () => {
    expect(calendarDateSchema.safeParse({ year: 842 }).success).toBe(true);
    expect(calendarDateSchema.safeParse({ era: "Age of Wolves", year: -120 }).success).toBe(true);
    expect(calendarDateSchema.safeParse({ year: 842, month: 3 }).success).toBe(true);
    expect(calendarDateSchema.safeParse({ year: 842, month: 3, day: 12 }).success).toBe(true);
  });

  it("rejects year 0 and broken granularity", () => {
    expect(calendarDateSchema.safeParse({ year: 0 }).success).toBe(false);
    expect(calendarDateSchema.safeParse({ month: 3 }).success).toBe(false);
    expect(calendarDateSchema.safeParse({ year: 842, day: 12 }).success).toBe(false);
  });

  it("validates recurrence units and positive intervals", () => {
    expect(recurrenceSchema.safeParse({ unit: "week", interval: 2 }).success).toBe(true);
    expect(recurrenceSchema.safeParse({ unit: "day", interval: 1 }).success).toBe(false);
    expect(recurrenceSchema.safeParse({ unit: "month", interval: 0 }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Events: dates without a year (DM issue #39)
// ---------------------------------------------------------------------------

describe("events dates without a year", () => {
  const fields = events.fields;

  it("accepts a recurring event whose start and end go without a year", () => {
    const recurring = { unit: "year", interval: 1 };
    expect(fields.safeParse({ start: { month: 3, day: 12 }, recurrence: recurring }).success).toBe(true);
    expect(
      fields.safeParse({
        start: { month: 3, day: 1 },
        end: { month: 3, day: 7 },
        recurrence: { unit: "week", interval: 2 },
      }).success,
    ).toBe(true);
    // A month alone is a year-less date too (it marks no day).
    expect(fields.safeParse({ start: { month: 3 }, recurrence: recurring }).success).toBe(true);
  });

  it("refuses a date without a year when the event does not recur, naming the date", () => {
    for (const key of ["start", "end"] as const) {
      const result = fields.safeParse({ [key]: { month: 3, day: 12 } });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path[0])).toEqual([key]);
      }
    }
  });

  it("refuses a year-less date that is not a month with a day", () => {
    const recurring = { unit: "year", interval: 1 };
    // A day without its month, an era, a year 0: none is a year-less date.
    expect(fields.safeParse({ start: { day: 12 }, recurrence: recurring }).success).toBe(false);
    expect(fields.safeParse({ start: { era: "Age of Wolves", month: 3 }, recurrence: recurring }).success).toBe(false);
    expect(fields.safeParse({ start: { year: 0, month: 3 }, recurrence: recurring }).success).toBe(false);
  });

  it("keeps the dated forms as they were", () => {
    expect(fields.safeParse({ start: { era: "Age of Wolves", year: -120, month: 7 } }).success).toBe(true);
    expect(fields.safeParse({ start: { year: 842, month: 3, day: 12 }, end: { year: 842, month: 3 } }).success).toBe(true);
    // A recurrence without any date marks no day; it is accepted.
    expect(fields.safeParse({ recurrence: { unit: "month", interval: 3 } }).success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Statistics block
// ---------------------------------------------------------------------------

describe("abilityModifier", () => {
  it("follows the SRD rule floor((score - 10) / 2)", () => {
    expect(abilityModifier(10)).toBe(0);
    expect(abilityModifier(20)).toBe(5);
    expect(abilityModifier(11)).toBe(0);
    expect(abilityModifier(8)).toBe(-1);
    expect(abilityModifier(9)).toBe(-1);
    expect(abilityModifier(27)).toBe(8);
  });
});

describe("statisticsSchema", () => {
  const base = {
    strength: 16,
    dexterity: 14,
    constitution: 15,
    intelligence: 10,
    wisdom: 12,
    charisma: 8,
    proficiencyBonus: 3,
    checksMastery: { wisdom: true },
    savesMastery: { constitution: true, wisdom: true },
    ac: 17,
    hp: { average: 66, formula: "12d8+12" },
    speed: { walk: 9, fly: 18 },
    initiative: 2,
    size: "large",
    senses: { darkvision: 18, tremorsense: 3 },
    passivePerception: 13,
    vulnerabilities: ["fire"],
    resistances: ["cold"],
    immunities: ["poison"],
  };

  it("accepts a full block", () => {
    expect(statisticsSchema.safeParse(base).success).toBe(true);
  });

  it("accepts an empty block and defaults the damage lists", () => {
    const parsed = statisticsSchema.parse({});
    expect(parsed.vulnerabilities).toEqual([]);
    expect(parsed.resistances).toEqual([]);
    expect(parsed.immunities).toEqual([]);
  });

  it("keeps damage-type entries as slug strings", () => {
    expect(statisticsSchema.safeParse({ ...base, vulnerabilities: [42] }).success).toBe(false);
  });

  it("rejects an unknown size", () => {
    expect(statisticsSchema.safeParse({ ...base, size: "colossal" }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Template strictness
// ---------------------------------------------------------------------------

describe("template strictness", () => {
  it("rejects fields the template does not know", () => {
    const parsed = templateSchemas.places.fields.safeParse({ population: "2M", nickname: "The Pearl" });
    expect(parsed.success).toBe(false);
  });

  it("rejects a statistics block on a catalog without statistics", () => {
    expect(templateSchemas.classes.fields.safeParse({ statistics: { ac: 10 } }).success).toBe(false);
  });

  it("accepts a statistics block on fauna", () => {
    expect(templateSchemas.fauna.fields.safeParse({ statistics: { ac: 12 } }).success).toBe(true);
  });

  it("accepts an empty fields object (no required field)", () => {
    expect(templateSchemas["characters-and-entities"].fields.safeParse({}).success).toBe(true);
  });
});
