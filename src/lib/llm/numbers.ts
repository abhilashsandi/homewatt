import { factLabels, type Facts } from "./facts";

type Kind = "kwh" | "hours" | "percent" | "ratio" | "cost" | "count";
type Known = { value: number; kind: Kind };

function kindOf(key: string): Kind {
  if (/kwh$/i.test(key)) return "kwh";
  if (/hours$/i.test(key)) return "hours";
  if (/percent$/i.test(key)) return "percent";
  if (/ratio$/i.test(key)) return "ratio";
  if (/cost$/i.test(key)) return "cost";
  return "count";
}

function knownNumbers(facts: Facts): Known[] {
  const known: Known[] = [];
  const visit = (value: unknown, key: string) => {
    if (typeof value === "number") known.push({ value: Math.abs(value), kind: kindOf(key) });
    else if (Array.isArray(value)) value.forEach((v) => visit(v, key));
    else if (value !== null && typeof value === "object") Object.entries(value).forEach(([k, v]) => visit(v, k));
  };
  visit(facts, "");
  for (const date of [facts.week.start, facts.week.end]) for (const part of date.split("-")) known.push({ value: Number(part), kind: "count" });
  return known;
}

// null means the word is never acceptable, because no fact can back it.
const WORDS: Record<string, number | null> = {
  zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  hundred: null, thousand: null, dozen: null, quarter: null,
};
const RATIO_WORDS: Record<string, number> = { half: 0.5, halved: 0.5, twice: 2, double: 2, doubled: 2, triple: 3, tripled: 3, thrice: 3, quadruple: 4, quadrupled: 4 };

const UNIT = String.raw`(?:\s*[-\s]?(kwh|kilowatt[- ]hours?|mwh|wh|watts?|kw|w|hours?|hrs?|h|minutes?|mins?|%|percent|x|×|times|cents?|dollars?|euros?|pounds?)(?![a-z]))?`;
const DIGITS = new RegExp(String.raw`([$€£¥]|\b[A-Z]{3}\s)?\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?${UNIT}`, "gi");
const SPELLED = new RegExp(String.raw`\b(${Object.keys(WORDS).join("|")})\b${UNIT}`, "gi");
const RATIOS = new RegExp(String.raw`\b(${Object.keys(RATIO_WORDS).join("|")})\b(?!-)`, "gi");

/** The kind a unit asks for, undefined for no unit, or null for a unit no fact uses. */
function kindOfUnit(unit: string | undefined): Kind | null | undefined {
  if (!unit) return undefined;
  const u = unit.toLowerCase();
  if (u === "kwh" || u.startsWith("kilowatt")) return "kwh";
  if (/^h(ours?|rs?)?$/.test(u)) return "hours";
  if (u === "%" || u === "percent") return "percent";
  if (u === "x" || u === "×" || u === "times") return "ratio";
  if (/^(dollar|euro|pound)/.test(u)) return "cost";
  return null;
}

/** Numbers in the prose that no fact supports, after rounding the fact to the precision used. */
export function unsupportedNumbers(prose: string, facts: Facts): string[] {
  const known = knownNumbers(facts);
  // A label may contain digits of its own.
  const text = [...factLabels(facts)].sort((a, b) => b.length - a.length).reduce((t, label) => t.replaceAll(label, " "), prose);
  const matches = (value: number, decimals: number, kind: Kind | undefined) =>
    known.some((k) => (kind === undefined || k.kind === kind) && Number(k.value.toFixed(decimals)) === value);

  const bad: string[] = [];
  for (const [whole, money, integer = "", fraction = "", unit] of text.matchAll(DIGITS)) {
    const isMoney = money !== undefined && (/[$€£¥]/.test(money) || money.trim().toUpperCase() === ("currency" in facts ? facts.currency : ""));
    const kind = isMoney ? "cost" : kindOfUnit(unit);
    if (kind === null || !matches(Number(integer.replaceAll(",", "") + fraction), Math.max(0, fraction.length - 1), kind)) bad.push(whole.trim());
  }
  for (const [whole, word = "", unit] of text.matchAll(SPELLED)) {
    const value = WORDS[word.toLowerCase()] ?? null;
    const kind = kindOfUnit(unit);
    if (value === null || kind === null || !matches(value, 0, kind)) bad.push(whole.trim());
  }
  for (const [whole, word = ""] of text.matchAll(RATIOS)) {
    const value = RATIO_WORDS[word.toLowerCase()] ?? 0;
    if (!matches(value, value < 1 ? 1 : 0, "ratio")) bad.push(whole.trim());
  }
  return bad;
}
