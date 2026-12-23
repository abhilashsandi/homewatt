import { createHash } from "node:crypto";
import { z } from "zod";
import type { HomeConfig } from "@/lib/config/schema";
import type { FallbackReason, NarrativeView } from "@/lib/report/types";
import type { Store } from "@/lib/store/store";
import type { Facts } from "./facts";
import { ModelError, type TextModel } from "./model";
import { validateNarrative, type Prose, type Suggestion } from "./narrative";
import { buildPrompt, PROMPT_VERSION } from "./prompt";
import { templateNarrative } from "./template";

const ATTEMPTS = 2;

const cachedSchema = z.object({
  headline: z.string(),
  summary: z.string(),
  highlights: z.array(z.object({ factId: z.string(), text: z.string() })),
  suggestions: z.array(z.object({ factId: z.string(), title: z.string(), why: z.string(), yaml: z.string() })),
  source: z.enum(["model", "template"]),
  reason: z.enum(["no-key", "limit", "invalid", "cut-short", "unavailable"]).nullable(),
  tokens: z.object({ input: z.number(), output: z.number() }),
});
type Written = z.output<typeof cachedSchema>;

/** The narrative with YAML placeholders still in place. */
export type Narrative = Omit<NarrativeView, "suggestions"> & { suggestions: Suggestion[] };

type NarrateArgs = { facts: Facts; model: TextModel | null; store: Store; limits: HomeConfig["llm"]; day: string; force: boolean };

const inFlight = new WeakMap<Store, Map<string, Promise<Written>>>();

async function write({ facts, model, store, limits, day }: NarrateArgs & { model: TextModel }): Promise<Written> {
  const tokens = { input: 0, output: 0 };
  let reason: FallbackReason = "unavailable";
  let problems: string[] = [];
  let best: { prose: Prose; suggestions: Suggestion[] } | null = null;

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (!store.takeCall(day, limits.maxCallsPerDay)) {
      reason = "limit";
      break;
    }
    try {
      const reply = await model.generate({ ...buildPrompt(facts, problems), maxOutputTokens: limits.maxOutputTokens, timeoutMs: limits.timeoutMs });
      tokens.input += reply.inputTokens;
      tokens.output += reply.outputTokens;
      const checked = validateNarrative(reply.output, facts);
      if (checked.prose) best = { prose: checked.prose, suggestions: checked.suggestions };
      problems = checked.problems;
      if (!problems.length) break;
      reason = "invalid";
    } catch (error) {
      reason = error instanceof ModelError ? error.reason : "unavailable";
      problems = reason === "cut-short" ? ["The reply was too long. Be briefer."] : reason === "invalid" ? ["The reply was not valid JSON for the schema."] : [];
      if (error instanceof ModelError) {
        tokens.input += error.inputTokens;
        tokens.output += error.outputTokens;
      }
    }
  }
  if (best) return { ...best.prose, suggestions: best.suggestions, source: "model", reason: null, tokens };
  return { ...templateNarrative(facts), source: "template", reason, tokens };
}

export async function narrate(args: NarrateArgs): Promise<Narrative> {
  const { facts, model, store, limits, day, force } = args;
  const view = (written: Written, cached: boolean): Narrative => ({
    ...written,
    model: model?.id ?? null,
    cached,
    callsToday: store.callsOn(day),
    maxCallsPerDay: limits.maxCallsPerDay,
  });
  if (!model) return view({ ...templateNarrative(facts), source: "template", reason: "no-key", tokens: { input: 0, output: 0 } }, false);

  const key = createHash("sha256").update(JSON.stringify([PROMPT_VERSION, model.id, facts])).digest("hex");
  const known = cachedSchema.safeParse(store.getReport(key));
  if (known.success && !force) return view(known.data, true);

  const pending = inFlight.get(store) ?? new Map<string, Promise<Written>>();
  inFlight.set(store, pending);
  const work = pending.get(key) ?? write({ ...args, model }).finally(() => pending.delete(key));
  pending.set(key, work);
  const written = await work;

  // A failed regeneration must not replace a report the model already wrote.
  if (written.source === "template" && known.success && known.data.source === "model") return view({ ...known.data, reason: written.reason }, true);
  if (written.reason === null || written.reason === "invalid" || written.reason === "cut-short") store.saveReport(key, written);
  return view(written, false);
}
