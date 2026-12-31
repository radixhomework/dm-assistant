import type { Ability } from "@dm/schemas";

/**
 * The 18 SRD skills with their associated ability. The names are the
 * SRD's own — the application never invents mechanics (charter rule 6)
 * — and what the records store. A mastered skill's modifier computes as
 * ability modifier + proficiency bonus; nothing is stored beyond the
 * name and the ability.
 *
 * `key` is the skill's entry under `enums.skills` in the i18n catalogs:
 * the views display the label and keep the name as the stored value.
 */
export const SRD_SKILLS: ReadonlyArray<{
  readonly name: string;
  readonly key: string;
  readonly ability: Ability;
}> = [
  { name: "Acrobatics", key: "acrobatics", ability: "dexterity" },
  { name: "Animal Handling", key: "animalHandling", ability: "wisdom" },
  { name: "Arcana", key: "arcana", ability: "intelligence" },
  { name: "Athletics", key: "athletics", ability: "strength" },
  { name: "Deception", key: "deception", ability: "charisma" },
  { name: "History", key: "history", ability: "intelligence" },
  { name: "Insight", key: "insight", ability: "wisdom" },
  { name: "Intimidation", key: "intimidation", ability: "charisma" },
  { name: "Investigation", key: "investigation", ability: "intelligence" },
  { name: "Medicine", key: "medicine", ability: "wisdom" },
  { name: "Nature", key: "nature", ability: "intelligence" },
  { name: "Perception", key: "perception", ability: "wisdom" },
  { name: "Performance", key: "performance", ability: "charisma" },
  { name: "Persuasion", key: "persuasion", ability: "charisma" },
  { name: "Religion", key: "religion", ability: "intelligence" },
  { name: "Sleight of Hand", key: "sleightOfHand", ability: "dexterity" },
  { name: "Stealth", key: "stealth", ability: "dexterity" },
  { name: "Survival", key: "survival", ability: "wisdom" },
];

const keysByName: ReadonlyMap<string, string> = new Map(
  SRD_SKILLS.map((skill) => [skill.name, skill.key]),
);

/** The catalog key of a stored skill name, or null for a name the SRD
 * list does not hold (the schema accepts any string). */
export function skillKey(name: string): string | null {
  return keysByName.get(name) ?? null;
}
