import { z } from "zod";
import { factDevices, factIds, type Facts } from "./facts";
import { unsupportedNumbers } from "./numbers";
import { checkYaml } from "./yaml";

/** Sent to the provider. Limits are checked afterwards, because not every provider supports them in a schema. */
export const replySchema = z.object({
  headline: z.string().describe("One short sentence about the week"),
  summary: z.string().describe("Two to four plain sentences"),
  highlights: z.array(z.object({ factId: z.string(), text: z.string() })).describe("At most 5, one sentence each"),
  suggestions: z.array(z.object({ factId: z.string(), title: z.string(), why: z.string(), yaml: z.string() })).describe("At most 3"),
});
export type Reply = z.output<typeof replySchema>;

const text = (max: number) => z.string().trim().min(1).max(max);
const suggestionSchema = z.object({ factId: z.string(), title: text(100), why: text(300), yaml: text(3000) });
const proseSchema = z.object({
  headline: text(160),
  summary: text(1000),
  highlights: z.array(z.object({ factId: z.string(), text: text(300) })).max(5),
  suggestions: z.array(z.unknown()).max(3),
});

export type Suggestion = z.output<typeof suggestionSchema>;
export type Prose = Omit<z.output<typeof proseSchema>, "suggestions">;

const WHOLE_HOME = /\b(whole|entire)[- ](home|house|household)|\b(household|home|house)('s)? (total|overall)|\btotal (household|home|house)\b/i;
const ENTITY_LIKE = /\b[a-z_]+\.[a-z0-9]+_[a-z0-9_]+\b/;

function proseProblems(prose: string, facts: Facts): string[] {
  const problems = unsupportedNumbers(prose, facts).map((n) => `"${n}" does not match any supplied fact.`);
  if (/https?:|www\./i.test(prose)) problems.push("Links are not allowed.");
  if (ENTITY_LIKE.test(prose)) problems.push("Entity IDs are not allowed.");
  if (WHOLE_HOME.test(prose)) problems.push("The tracked devices are not the whole home.");
  return problems;
}

/** Prose is all or nothing. Suggestions are judged one by one, so a bad one can be dropped. */
export function validateNarrative(reply: unknown, facts: Facts): { prose: Prose | null; suggestions: Suggestion[]; problems: string[] } {
  const parsed = proseSchema.safeParse(reply);
  if (!parsed.success) return { prose: null, suggestions: [], problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const { suggestions: raw, ...prose } = parsed.data;
  const ids = factIds(facts);
  const devices = factDevices(facts);

  const problems = [prose.headline, prose.summary, ...prose.highlights.map((h) => h.text)].flatMap((t) => proseProblems(t, facts));
  for (const h of prose.highlights) if (!ids.has(h.factId)) problems.push(`"${h.factId}" is not a supplied factId.`);
  const proseIsGood = problems.length === 0;

  const suggestions: Suggestion[] = [];
  raw.forEach((item, i) => {
    const s = suggestionSchema.safeParse(item);
    const found = s.success
      ? [...(ids.has(s.data.factId) ? [] : [`"${s.data.factId}" is not a supplied factId.`]), ...proseProblems(`${s.data.title}\n${s.data.why}`, facts), checkYaml(s.data.yaml, devices)].filter((p) => p !== null)
      : ["it has a missing or oversized field."];
    if (s.success && !found.length) suggestions.push(s.data);
    else problems.push(`Suggestion ${i + 1}: ${found.join(" ")}`);
  });
  return { prose: proseIsGood ? prose : null, suggestions, problems };
}
