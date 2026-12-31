import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import { Field, inputClass } from "./form.js";
import { alphabeticalEnums, classifyField, enumOptions } from "./field-classify.js";
import { ProseEditor } from "../editor/prose-editor.js";
import { ReferenceInput } from "./reference-input.js";
import { AssetField } from "./asset-field.js";
import { AssetManager, type PickedAsset } from "./assets-manager.js";
import { diceAverage } from "../editor/dice.js";
import { SRD_SKILLS, skillKey } from "../stats/srd-skills.js";
import { CONDITIONS, DAMAGE_TYPES } from "../stats/srd-lists.js";
import { useDistanceUnit } from "../stats/use-distance-unit.js";
import { useCalendarDefinition } from "../calendar/use-calendar.js";
import { useLabelCompare } from "../i18n/sort.js";
import {
  abilityModifier,
  alignmentValues,
  creatureTypeValues,
  type CalendarSettings,
  type TemplateSchema,
} from "@dm/schemas";

type Fields = Record<string, unknown>;

/** Prose fields use the full rich-text editor (toolbar + mentions).
 * `onPickImage` threads the asset manager down: the toolbar's image
 * action awaits it instead of prompting for a URL. */
function ProseControl(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onPickImage?: () => Promise<PickedAsset | null>;
}) {
  // No <label> wrapper: a label forwards clicks to the first control,
  // which here is the toolbar's Bold button — clicking the field label
  // would toggle bold.
  //
  // Only emit actual changes: TipTap normalizes the initial content and
  // fires onUpdate once on mount, which would inject empty-string keys.
  const lastEmitted = useRef(props.value);
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span>{props.label}</span>
      <ProseEditor
        markdown={props.value}
        onChange={(markdown) => {
          if (markdown === lastEmitted.current) return;
          lastEmitted.current = markdown;
          props.onChange(markdown);
        }}
        onPickImage={props.onPickImage}
      />
    </div>
  );
}

/** Currency-aware money: amount + GP/SP/CP (factor 10 between each). */
function MoneyControl(props: {
  readonly label: string;
  readonly value: { amount?: number; currency?: string };
  readonly onChange: (value: Fields) => void;
}) {
  const { t } = useTranslation();
  return (
    <Field label={props.label}>
      <div className="flex gap-2">
        <input
          type="number"
          step="any"
          value={props.value.amount ?? ""}
          onChange={(event) =>
            props.onChange({
              ...props.value,
              amount: event.target.value === "" ? undefined : Number(event.target.value),
              // The selected currency survives amount edits; the GP
              // default only fills in when none was ever chosen.
              currency: event.target.value === "" ? props.value.currency : (props.value.currency ?? "gp"),
            })
          }
          className={inputClass}
        />
        <select
          value={props.value.currency ?? "gp"}
          onChange={(event) => props.onChange({ ...props.value, currency: event.target.value })}
          className={inputClass}
        >
          <option value="gp">{t("money.gp")}</option>
          <option value="sp">{t("money.sp")}</option>
          <option value="cp">{t("money.cp")}</option>
        </select>
      </div>
    </Field>
  );
}

/** Length of the selected month; without a selection, the longest month
 * keeps the day select meaningful. */
function monthLengthOf(
  definition: CalendarSettings,
  month: number | undefined,
): number {
  if (month !== undefined) {
    return definition.months[month - 1]?.days ?? 1;
  }
  return Math.max(...definition.months.map((entry) => entry.days));
}

/**
 * Structured calendar date (era, signed year without year 0, month, day),
 * fed by the world calendar definition when one exists: the month becomes
 * a named select and the day input caps at the month's length. Without a
 * definition it falls back to numeric month/day inputs.
 */
function DateControl(props: {
  readonly label: string;
  readonly value: { era?: string; year?: number; month?: number; day?: number };
  readonly onChange: (value: Fields) => void;
}) {
  const { t } = useTranslation();
  const { definition } = useCalendarDefinition();
  const value = props.value;
  const set = (patch: Fields) => props.onChange({ ...value, ...patch });
  const monthLength = definition
    ? monthLengthOf(definition, value.month)
    : undefined;
  return (
    <Field label={props.label}>
      <div className="flex flex-wrap gap-2">
        <input
          placeholder={t("record.era")}
          value={value.era ?? ""}
          onChange={(event) => set({ era: event.target.value === "" ? undefined : event.target.value })}
          className={`${inputClass} w-28`}
        />
        <input
          type="number"
          placeholder={t("record.year")}
          value={value.year ?? ""}
          onChange={(event) => set({ year: event.target.value === "" ? undefined : Number(event.target.value) })
          }
          className={inputClass}
        />
        {definition ? (
          <select
            aria-label={t("record.month")}
            value={value.month ?? ""}
            onChange={(event) =>
              set({ month: event.target.value === "" ? undefined : Number(event.target.value) })
            }
            className={inputClass}
          >
            <option value="">—</option>
            {definition.months.map((month, index) => (
              <option key={month.name} value={index + 1}>
                {month.name}
              </option>
            ))}
          </select>
        ) : (
          <input
            type="number"
            placeholder={t("record.month")}
            min={1}
            value={value.month ?? ""}
            onChange={(event) => set({ month: event.target.value === "" ? undefined : Number(event.target.value) })}
            className={`${inputClass} w-20`}
          />
        )}
        {definition ? (
          <select
            aria-label={t("record.day")}
            value={value.day ?? ""}
            onChange={(event) =>
              set({ day: event.target.value === "" ? undefined : Number(event.target.value) })
            }
            className={inputClass}
          >
            <option value="">—</option>
            {Array.from({ length: monthLength ?? 1 }).map((_, index) => (
              <option key={index + 1} value={index + 1}>
                {index + 1}
              </option>
            ))}
          </select>
        ) : (
          <input
            type="number"
            placeholder={t("record.day")}
            min={1}
            value={value.day ?? ""}
            onChange={(event) => set({ day: event.target.value === "" ? undefined : Number(event.target.value) })}
            className={`${inputClass} w-20`}
          />
        )}
      </div>
    </Field>
  );
}

/**
 * Recurrence: opt-in through the checkbox (none by default); when
 * checked, the event repeats every N weeks / months / years, anchored
 * on the start. Unchecking clears the recurrence value entirely (the
 * form drops the emptied key from the payload).
 */
function RecurrenceControl(props: {
  readonly label: string;
  readonly value: { unit?: string; interval?: number };
  readonly onChange: (value: Fields | undefined) => void;
}) {
  const { t } = useTranslation();
  const recurring = props.value.unit !== undefined || props.value.interval !== undefined;
  // No <label> wrapper (Field nests labels): the checkbox keeps its own
  // accessible name.
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span>{props.label}</span>
      <label className="flex w-fit items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={recurring}
          onChange={(event) =>
            props.onChange(event.target.checked ? { unit: "week", interval: 1 } : undefined)
          }
        />
        {t("record.recurring")}
      </label>
      {recurring && (
        <div className="flex gap-2">
          <select
            aria-label={t("recurrence.unit")}
            value={props.value.unit ?? "week"}
            onChange={(event) => props.onChange({ ...props.value, unit: event.target.value })}
            className={inputClass}
          >
            <option value="week">{t("recurrence.weeks")}</option>
            <option value="month">{t("recurrence.months")}</option>
            <option value="year">{t("recurrence.years")}</option>
          </select>
          <input
            type="number"
            aria-label={t("recurrence.interval")}
            min={1}
            value={props.value.interval ?? 1}
            onChange={(event) =>
              props.onChange({ ...props.value, interval: Number(event.target.value) || 1 })
            }
            className={inputClass}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The reusable Statistics block. Raw ability scores are entered; the SRD
 * modifier shows next to each input once it is not being edited.
 */
function StatisticsControl(props: {
  readonly label: string;
  readonly value: Fields;
  readonly onChange: (value: Fields) => void;
}) {
  const { t } = useTranslation();
  const abilities = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"] as const;
  const abilityLabels: Record<string, string> = {
    strength: t("stats.strength"),
    dexterity: t("stats.dexterity"),
    constitution: t("stats.constitution"),
    intelligence: t("stats.intelligence"),
    wisdom: t("stats.wisdom"),
    charisma: t("stats.charisma"),
  };
  const setAbility = (ability: string, raw: string) => {
    props.onChange({
      ...props.value,
      [ability]: raw === "" ? undefined : Number(raw),
    });
  };
  const setPart = (key: string, value: unknown) => props.onChange({ ...props.value, [key]: value });
  const numberPart = (key: string) => {
    const value = props.value[key];
    return typeof value === "number" ? value : "";
  };
  const textPart = (key: string) => {
    const value = props.value[key];
    return typeof value === "string" ? value : "";
  };
  // hp is the nested { average, formula } object of the statistics value.
  const hp = props.value.hp as { average?: number; formula?: string } | undefined;
  const masteryFlags = (key: "checksMastery" | "savesMastery") =>
    (props.value[key] ?? {}) as Record<string, boolean | undefined>;
  const masteryFlag = (key: "checksMastery" | "savesMastery", ability: string) =>
    masteryFlags(key)[ability] === true;
  const setMastery = (
    key: "checksMastery" | "savesMastery",
    ability: string,
    checked: boolean,
  ): void => {
    setPart(key, { ...masteryFlags(key), [ability]: checked });
  };
  type SkillEntry = {
    rowId?: string;
    name: string;
    ability: "strength" | "dexterity" | "constitution" | "intelligence" | "wisdom" | "charisma";
    modifier?: number;
  };
  const skills = ((props.value.skills ?? []) as SkillEntry[]).map((entry) => {
    // Stable ids derived from the name: records store no rowId, and an
    // id minted with Math.random() at render would churn every render.
    const rowId =
      entry.rowId ?? `skill-${entry.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;
    return { ...entry, rowId };
  }) as Array<{
    rowId: string;
    name: string;
    ability: "strength" | "dexterity" | "constitution" | "intelligence" | "wisdom" | "charisma";
    modifier?: number;
  }>;
  // The world's distance unit labels the speed and sense sections; the
  // values themselves stay unitless inputs in edit mode.
  const unit = useDistanceUnit();
  /** Résout une clé de dégât ou d'état vers son libellé, avec repli sur
   * la chaîne stockée (données antérieures aux enums). */
  const entryLabel = (entry: string): string =>
    t(`enums.damageTypes.${entry}`, {
      defaultValue: t(`enums.conditions.${entry}`, { defaultValue: entry }),
    });
  // A skill shows its catalog label; its stored name is the stored value.
  const skillLabel = (name: string): string => {
    const key = skillKey(name);
    return key === null ? name : t(`enums.skills.${key}`, { defaultValue: name });
  };
  // The pick lists without an intrinsic order read alphabetically in
  // the UI language; size, rarity and alignment keep theirs. Only the
  // pick lists sort — the picked values keep the order they were picked in.
  const compare = useLabelCompare();
  const byLabel =
    (label: (value: string) => string) =>
    (a: { key: string }, b: { key: string }): number =>
      compare(label(a.key), label(b.key));
  const sortedCreatureTypes = [...creatureTypeValues].sort((a, b) =>
    compare(t(`enums.creatureType.${a}`), t(`enums.creatureType.${b}`)),
  );



  return (
    <Field label={props.label}>
      <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-3">
        {/* Pseudo-table: characteristics / values / check mastery / save
         * mastery, all aligned on the same six columns. */}
        <div className="grid grid-cols-7 items-center gap-x-2 gap-y-1 text-sm">
          <span className="text-muted">{t("stats.characteristics")}</span>
          {abilities.map((ability) => (
            <span key={`label-${ability}`} className="text-center text-xs uppercase tracking-wide text-muted">
              {t(`stats.abbr.${ability}`)}
            </span>
          ))}
          <span className="text-muted">{t("stats.values")}</span>
          {abilities.map((ability) => (
            <input
              key={`score-${ability}`}
              type="number"
              aria-label={abilityLabels[ability]}
              value={typeof props.value[ability] === "number" ? props.value[ability] : ""}
              onChange={(event) => setAbility(ability, event.target.value)}
              className={`${inputClass} w-full px-2 py-1 text-center`}
            />
          ))}
          <span className="text-muted">{t("stats.checksMastery")}</span>
          {abilities.map((ability) => (
            <label key={`check-${ability}`} className="flex justify-center">
              <input
                type="checkbox"
                aria-label={`${t("stats.abilityChecks")} ${abilityLabels[ability]}`}
                checked={masteryFlag("checksMastery", ability)}
                onChange={(event) => setMastery("checksMastery", ability, event.target.checked)}
              />
            </label>
          ))}
          <span className="text-muted">{t("stats.savesMastery")}</span>
          {abilities.map((ability) => (
            <label key={`save-${ability}`} className="flex justify-center">
              <input
                type="checkbox"
                aria-label={`${t("stats.savesMastery")} ${abilityLabels[ability]}`}
                checked={masteryFlag("savesMastery", ability)}
                onChange={(event) => setMastery("savesMastery", ability, event.target.checked)}
              />
            </label>
          ))}
        </div>
        {/* AC, passive perception, initiative, proficiency bonus */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Field label={t("stats.ac")}>
            <input
              type="number"
              value={numberPart("ac")}
              onChange={(event) => setPart("ac", event.target.value === "" ? undefined : Number(event.target.value))}
              className={`${inputClass} w-20`}
            />
          </Field>
          <Field label={t("stats.passivePerception")}>
            <input
              type="number"
              value={numberPart("passivePerception")}
              onChange={(event) =>
                setPart("passivePerception", event.target.value === "" ? undefined : Number(event.target.value))
              }
              className={`${inputClass} w-20`}
            />
          </Field>
          <Field label={t("stats.initiative")}>
            <input
              type="number"
              value={numberPart("initiative")}
              onChange={(event) =>
                setPart("initiative", event.target.value === "" ? undefined : Number(event.target.value))
              }
              className={`${inputClass} w-20`}
            />
          </Field>
          <Field label={t("stats.proficiencyBonus")}>
            <input
              type="number"
              value={typeof props.value.proficiencyBonus === "number" ? props.value.proficiencyBonus : ""}
              onChange={(event) =>
                setPart("proficiencyBonus", event.target.value === "" ? undefined : Number(event.target.value))
              }
              className={`${inputClass} w-20`}
            />
          </Field>
        </div>
        {/* HP formula — the average is computed automatically */}
        <Field label={t("stats.hpFormula")}>
          <div className="flex items-center gap-2">
            <input
              value={hp?.formula ?? ""}
              onChange={(event) => {
                const formula = event.target.value;
                if (formula.trim() === "") {
                  // An emptied formula drops the HP block entirely.
                  setPart("hp", undefined);
                  return;
                }
                // The average stores only when the formula parses — an
                // unsupported formula keeps its text without an invented
                // average.
                const average = diceAverage(formula);
                setPart("hp", { formula, average: average ?? undefined });
              }}
              className={inputClass}
            />
            {hp?.formula !== undefined && diceAverage(hp.formula) !== null && (
              <span className="text-sm text-muted">
                {t("stats.hpAverage")} : {diceAverage(hp.formula)}
              </span>
            )}
          </div>
        </Field>
        {/* Speeds */}
        {(() => {
          const speed = (props.value.speed ?? {}) as Record<string, number | undefined>;
          const speeds: Array<readonly [string, string]> = [
            ["walk", t("stats.speedWalk")],
            ["fly", t("stats.speedFly")],
            ["swim", t("stats.speedSwim")],
            ["climb", t("stats.speedClimb")],
            ["burrow", t("stats.speedBurrow")],
          ];
          const setSpeed = (key: string, raw: string): void => {
            setPart("speed", {
              ...speed,
              [key]: raw === "" ? undefined : Number(raw),
            });
          };
          return (
            <Field label={`${t("stats.speed")} (${unit})`}>
              <div className="flex flex-wrap gap-2">
                {speeds.map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1 text-sm">
                    <span className="text-muted">{label}</span>
                    <input
                      type="number"
                      aria-label={`${t("stats.speed")} ${label}`}
                      value={typeof speed[key] === "number" ? speed[key] : ""}
                      onChange={(event) => setSpeed(key, event.target.value)}
                      className={`${inputClass} w-20`}
                    />
                  </label>
                ))}
              </div>
            </Field>
          );
        })()}
        {/* Senses */}
        {(() => {
          const senses = (props.value.senses ?? {}) as Record<string, number | undefined>;
          const senseInputs: Array<readonly [string, string]> = [
            ["darkvision", t("stats.darkvision")],
            ["blindsight", t("stats.blindsight")],
            ["truesight", t("stats.truesight")],
            ["tremorsense", t("stats.tremorsense")],
          ];
          const setSense = (key: string, raw: string): void => {
            setPart("senses", {
              ...senses,
              [key]: raw === "" ? undefined : Number(raw),
            });
          };
          return (
            <Field label={`${t("stats.senses")} (${unit})`}>
              <div className="flex flex-wrap gap-2">
                {senseInputs.map(([key, label]) => (
                  <label key={key} className="flex items-center gap-1 text-sm">
                    <span className="text-muted">{label}</span>
                    <input
                      type="number"
                      aria-label={`${t("stats.senses")} ${label}`}
                      value={typeof senses[key] === "number" ? senses[key] : ""}
                      onChange={(event) => setSense(key, event.target.value)}
                      className={`${inputClass} w-20`}
                    />
                  </label>
                ))}
              </div>
            </Field>
          );
        })()}
        {/* Equipment: the free-text line SRD stat blocks print below the
         * senses. */}
        <Field label={t("stats.equipment")}>
          <input
            value={textPart("equipment")}
            onChange={(event) =>
              setPart("equipment", event.target.value === "" ? undefined : event.target.value)
            }
            className={inputClass}
          />
        </Field>
        {/* Alignment, creature type, size */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Field label={t("stats.alignment")}>
            <select
              value={textPart("alignment")}
              onChange={(event) =>
                setPart("alignment", event.target.value === "" ? undefined : event.target.value)
              }
              className={inputClass}
            >
              <option value="">—</option>
              {alignmentValues.map((value) => (
                <option key={value} value={value}>
                  {t(`enums.alignment.${value}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("stats.creatureType")}>
            <select
              value={textPart("creatureType")}
              onChange={(event) =>
                setPart("creatureType", event.target.value === "" ? undefined : event.target.value)
              }
              className={inputClass}
            >
              <option value="">—</option>
              {sortedCreatureTypes.map((value) => (
                <option key={value} value={value}>
                  {t(`enums.creatureType.${value}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("stats.size")}>
            <select
              value={textPart("size")}
              onChange={(event) => setPart("size", event.target.value === "" ? undefined : event.target.value)}
              className={inputClass}
            >
              <option value="">—</option>
              {["tiny", "small", "medium", "large", "huge", "gargantuan"].map((size) => (
                <option key={size} value={size}>
                  {t(`enums.size.${size}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {/* Skills: mastered skills picked from the SRD list — the modifier
         * computes live (ability modifier + proficiency bonus). */}
        <Field label={t("stats.skills")}>
          <div className="flex flex-col gap-1">
            {skills.map((skill) => {
              const score = props.value[skill.ability];
              const base =
                typeof score === "number" ? abilityModifier(score) : 0;
              const prof =
                typeof props.value.proficiencyBonus === "number"
                  ? props.value.proficiencyBonus
                  : 0;
              // The modifier prefills with ability + proficiency but stays
              // editable: out-of-sheet factors may adjust it.
              const total =
                typeof skill.modifier === "number" ? skill.modifier : base + prof;
              return (
                <div key={skill.rowId} className="flex items-center gap-2 text-sm">
                  <span className="flex-1 text-ink">{skillLabel(skill.name)}</span>
                  <span className="text-muted">
                    {t(`stats.${skill.ability}`)} · {t("stats.proficiencyBonus")}{" "}
                    {prof}
                  </span>
                  <input
                    type="number"
                    aria-label={`${t("stats.skillModifierOf", { skill: skillLabel(skill.name) })}`}
                    value={total}
                    onChange={(event) => {
                      const raw = event.target.value;
                      setPart(
                        "skills",
                        skills.map((entry) =>
                          entry.rowId === skill.rowId
                            ? { ...entry, modifier: raw === "" ? undefined : Number(raw) }
                            : entry,
                        ),
                      );
                    }}
                    className={`${inputClass} w-20`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setPart(
                        "skills",
                        skills.filter((entry) => entry.rowId !== skill.rowId),
                      )
                    }
                    className="text-sm text-radish transition-colors duration-200 hover:underline"
                  >
                    {t("common.remove")}
                  </button>
                </div>
              );
            })}
            {(() => {
              const available = SRD_SKILLS
                .filter((srd) => !skills.some((skill) => skill.name === srd.name))
                .sort((a, b) => compare(skillLabel(a.name), skillLabel(b.name)));
              if (available.length === 0) return null;
              return (
                <select
                  aria-label={t("stats.addSkill")}
                  value=""
                  onChange={(event) => {
                    const picked = SRD_SKILLS.find((s) => s.name === event.target.value);
                    if (!picked) return;
                    setPart("skills", [
                      ...skills,
                      {
                        rowId: `skill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        name: picked.name,
                        ability: picked.ability,
                      },
                    ]);
                  }}
                  className={inputClass}
                >
                  <option value="">{t("stats.addSkill")}</option>
                  {available.map((srd) => (
                    <option key={srd.name} value={srd.name}>
                      {skillLabel(srd.name)} ({t(`stats.${srd.ability}`)})
                    </option>
                  ))}
                </select>
              );
            })()}
          </div>
        </Field>
        {/* Damage lists: static SRD lists (damage types; immunities also
         * accept the conditions). */}
        {([
          ["resistances", t("stats.resistances"), DAMAGE_TYPES],
          ["vulnerabilities", t("stats.vulnerabilities"), DAMAGE_TYPES],
        ] as const).map(([key, label, entries]) => (
          <Field key={key} label={label}>
            <div className="flex flex-col gap-1">
              {((props.value[key] ?? []) as string[]).map((entry) => (
                <span
                  key={entry}
                  className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  {entryLabel(entry)}
                  <button
                    type="button"
                    onClick={() =>
                      setPart(
                        key,
                        ((props.value[key] ?? []) as string[]).filter(
                          (candidate) => candidate !== entry,
                        ),
                      )
                    }
                    className="text-sm text-radish transition-colors duration-200 hover:underline"
                  >
                    {t("common.remove")}
                  </button>
                </span>
              ))}
              {(() => {
                const current = (props.value[key] ?? []) as string[];
                const available = entries
                  .filter((candidate) => !current.includes(candidate.key))
                  .sort(
                    byLabel((value) =>
                      t(`enums.damageTypes.${value}`, { defaultValue: value }),
                    ),
                  );
                if (available.length === 0) return null;
                return (
                  <select
                    aria-label={label}
                    value=""
                    onChange={(event) => {
                      if (event.target.value !== "") {
                        setPart(key, [...current, event.target.value]);
                      }
                    }}
                    className={inputClass}
                  >
                    <option value="">{t("stats.damageTypeAdd")}</option>
                    {available.map((candidate) => (
                      <option key={candidate.key} value={candidate.key}>
                        {t(`enums.damageTypes.${candidate.key}`, { defaultValue: candidate.key })}
                      </option>
                    ))}
                  </select>
                );
              })()}
            </div>
          </Field>
        ))}
        <Field label={t("stats.immunities")}>
          <div className="flex flex-col gap-1">
            {((props.value.immunities ?? []) as string[]).map((entry) => (
              <span
                key={entry}
                className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-2 text-sm"
              >
                {entryLabel(entry)}
                <button
                  type="button"
                  onClick={() =>
                    setPart(
                      "immunities",
                      ((props.value.immunities ?? []) as string[]).filter(
                        (candidate) => candidate !== entry,
                      ),
                    )
                  }
                  className="text-sm text-radish transition-colors duration-200 hover:underline"
                >
                  {t("common.remove")}
                </button>
              </span>
            ))}
            <div className="flex flex-wrap gap-2">
              {([
                [DAMAGE_TYPES, "damageTypes", t("stats.damageTypeAdd")],
                [CONDITIONS, "conditions", t("stats.conditionAdd")],
              ] as const).map(([entries, namespace, listLabel]) => {
                const available = entries
                  .filter(
                    (candidate) =>
                      !((props.value.immunities ?? []) as string[]).includes(
                        candidate.key,
                      ),
                  )
                  .sort(
                    byLabel((value) =>
                      t(`enums.${namespace}.${value}`, { defaultValue: value }),
                    ),
                  );
                if (available.length === 0) return null;
                return (
                  <select
                    key={namespace}
                    aria-label={`${t("stats.immunities")} — ${listLabel}`}
                    value=""
                    onChange={(event) => {
                      if (event.target.value !== "") {
                        setPart(
                          "immunities",
                          [
                            ...((props.value.immunities ?? []) as string[]),
                            event.target.value,
                          ],
                        );
                      }
                    }}
                    className={inputClass}
                  >
                    <option value="">{listLabel}</option>
                    {available.map((candidate) => (
                      <option key={candidate.key} value={candidate.key}>
                        {t(`enums.${namespace}.${candidate.key}`, {
                          defaultValue: candidate.key,
                        })}
                      </option>
                    ))}
                  </select>
                );
              })}
            </div>
          </div>
        </Field>
      </div>
    </Field>
  );
}

/**
 * Generic form renderer: one control per template field, in template
 * order, driven by the template schema (template-schemas capability).
 * Reference fields live in the relationships table: they render below
 * the schema fields with their own attach/detach controls (phase 6).
 */
export function RecordFormFields(props: {
  readonly hideReferenceFields?: readonly string[];
  readonly schema: TemplateSchema;
  readonly fields: Fields;
  readonly onChange: (fields: Fields) => void;
  readonly references?: Record<string, Array<{ slug: string; title: string }>>;
  readonly onAttachReference?: (field: string, targetSlug: string) => void;
  readonly onDetachReference?: (field: string, targetSlug: string) => void;
}) {
  const { t } = useTranslation();
  const compare = useLabelCompare();
  const shape = (props.schema.fields as unknown as {
    shape: Record<string, unknown>;
  }).shape;
  // The shared asset manager behind the editors' image action: opened
  // as a promise the toolbar awaits (record-editor spec — never a URL
  // prompt). It writes nothing itself: the editor inserts the choice.
  const [imagePick, setImagePick] = useState<{
    resolve: (picked: PickedAsset | null) => void;
  } | null>(null);
  const openImagePicker = (): Promise<PickedAsset | null> =>
    new Promise((resolve) => setImagePick({ resolve }));

  const setField = (key: string, value: unknown) => {
    const next = { ...props.fields };
    // An absent value removes the key: JSON.stringify would otherwise
    // turn undefined members into nulls the schema rejects. An empty
    // string counts as absent too (a cleared weight, level or enum
    // select) — the schemas reject "" on constrained fields. An object
    // whose every member is undefined counts as absent as well (a
    // cleared date, an unchecked recurrence).
    const allUndefined =
      typeof value === "object" &&
      value !== null &&
      Object.values(value).every((part) => part === undefined);
    if (value === undefined || value === null || value === "" || allUndefined) {
      delete next[key];
    } else {
      next[key] = value;
    }
    props.onChange(next);
  };

  const controls: Array<ReturnType<typeof Field>> = [];
  for (const [key, schema] of Object.entries(shape)) {
    const kind = classifyField(key, schema);
    const label = t(`fields.${key}`);
    const value = props.fields[key];
    const asString = typeof value === "string" ? value : "";
    const asObject = (value ?? {}) as Fields;

    switch (kind) {
      case "prose":
        controls.push(
          <ProseControl
            key={key}
            label={label}
            value={asString}
            onChange={(v) => setField(key, v)}
            onPickImage={openImagePicker}
          />,
        );
        break;
      case "money":
        controls.push(<MoneyControl key={key} label={label} value={asObject} onChange={(v) => setField(key, v)} />);
        break;
      case "calendarDate":
        controls.push(<DateControl key={key} label={label} value={asObject} onChange={(v) => setField(key, v)} />);
        break;
      case "recurrence":
        controls.push(
          <RecurrenceControl key={key} label={label} value={asObject} onChange={(v) => setField(key, v)} />,
        );
        break;
      case "statistics":
        controls.push(
          <StatisticsControl key={key} label={label} value={asObject} onChange={(v) => setField(key, v)} />,
        );
        break;
      case "enum": {
        const options = enumOptions(schema) ?? [];
        // Only the lists named here sort alphabetically; the others keep
        // the template's order until the DM asks.
        const listed = alphabeticalEnums.has(key)
          ? [...options].sort((a, b) =>
              compare(t(`enums.${key}.${a}`, { defaultValue: a }), t(`enums.${key}.${b}`, { defaultValue: b })),
            )
          : options;
        controls.push(
          <Field key={key} label={label}>
            <select
              name={key}
              value={asString}
              onChange={(event) => setField(key, event.target.value === "" ? undefined : event.target.value)}
              className={inputClass}
            >
              <option value="">—</option>
              {listed.map((option) => (
                <option key={option} value={option}>
                  {t(`enums.${key}.${option}`, {
                    defaultValue: option.replaceAll("_", " "),
                  })}
                </option>
              ))}
            </select>
          </Field>,
        );
        break;
      }
      case "order":
        controls.push(
          <Field key={key} label={label}>
            <input
              name={key}
              type="number"
              min={0}
              value={typeof value === "number" ? value : ""}
              onChange={(event) =>
                setField(key, event.target.value === "" ? undefined : Number(event.target.value))
              }
              className={`${inputClass} w-24`}
            />
          </Field>,
        );
        break;
      case "asset":
        controls.push(
          <AssetField
            key={key}
            label={label}
            value={asString}
            onChange={(v) => setField(key, v)}
          />,
        );
        break;
      case "text":
        controls.push(
          <Field key={key} label={label}>
            <input
              name={key}
              value={asString}
              onChange={(event) => setField(key, event.target.value)}
              className={inputClass}
            />
          </Field>,
        );
        break;
    }
  }


  // Hierarchy parents are immutable: their pickers are hidden — the
  // parent was set at creation and never re-assigned.
  const hiddenRefs = new Set(props.hideReferenceFields ?? []);
  const referenceEntries = Object.entries(props.schema.references).filter(
    ([field]) => !hiddenRefs.has(field),
  );
  return (
    <div className="flex flex-col gap-4">
      {controls}
      {imagePick !== null && (
        <AssetManager
          onPick={(picked) => {
            imagePick.resolve(picked);
            setImagePick(null);
          }}
          onClose={() => {
            imagePick.resolve(null);
            setImagePick(null);
          }}
        />
      )}
      {referenceEntries.map(([field, declaration]) => {
        const current = props.references?.[field] ?? [];
        // A 0..1 field carries at most one value: once attached, the
        // search input hides (attaching again would silently replace).
        // The input returns after a removal, and 0..n fields always
        // keep it to invite adding more.
        const acceptsMore =
          declaration.cardinality === "many" || current.length === 0;
        return (
          <Field key={field} label={t(`fields.${field}`)}>
            <div className="flex flex-col gap-1">
              {current.map((target) => (
                <span
                  key={target.slug}
                  className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  {target.title}
                  {props.onDetachReference && (
                    <button
                      type="button"
                      onClick={() => props.onDetachReference?.(field, target.slug)}
                      className="text-sm text-radish transition-colors duration-200 hover:underline"
                    >
                      {t("common.remove")}
                    </button>
                  )}
                </span>
              ))}
              {props.onAttachReference && acceptsMore && (
                <ReferenceInput
                  targetTypes={declaration.targets}
                  placeholder={t("record.referenceSearch")}
                  onPick={(slug) => props.onAttachReference?.(field, slug)}
                />
              )}
            </div>
          </Field>
        );
      })}
    </div>
  );
}
