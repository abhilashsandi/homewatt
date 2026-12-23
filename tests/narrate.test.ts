import { readFileSync } from "node:fs";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { buildFacts } from "@/lib/llm/facts";
import { createTextModel, ModelError, sdkTextModel, type TextModel } from "@/lib/llm/model";
import { narrate } from "@/lib/llm/narrate";
import { memoryStore } from "@/lib/store/store";

const facts = buildFacts(
  { devices: [], top: [], others: { count: 0, kwh: 0 }, runtime: [], spikes: [], notes: [], coverage: { configured: 3, reporting: 2, complete: 2 }, trackedKwh: 61.4, trackedCost: null },
  { start: "2026-03-09", end: "2026-03-15" },
  "USD",
);
const good = { headline: "A calm week", summary: "2 of 3 devices used 61.4 kWh.", highlights: [], suggestions: [] };
const bad = { ...good, summary: "They used 999 kWh." };
const limits = { maxOutputTokens: 1500, maxCallsPerDay: 10, timeoutMs: 1000 };

function setup(...replies: (object | Error)[]) {
  const generate = vi.fn<TextModel["generate"]>();
  for (const r of replies) {
    if (r instanceof Error) generate.mockRejectedValueOnce(r);
    else generate.mockResolvedValueOnce({ output: r, inputTokens: 100, outputTokens: 20 });
  }
  const store = memoryStore();
  const model: TextModel = { id: "test:model", generate };
  const go = (extra: object = {}) => narrate({ facts, model, store, limits, day: "2026-03-18", force: false, ...extra });
  return { generate, store, go };
}

describe("AC-32 retry, then fall back", () => {
  it("uses a good first reply", async () => {
    const { go, generate } = setup(good);
    expect(await go()).toMatchObject({ source: "model", reason: null, headline: "A calm week", tokens: { input: 100, output: 20 }, model: "test:model" });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("retries once, tells the model what was wrong, and adds up the tokens", async () => {
    const { go, generate } = setup(bad, good);
    expect(await go()).toMatchObject({ source: "model", tokens: { input: 200, output: 40 }, callsToday: 2 });
    expect(generate.mock.calls[1]?.[0].prompt).toMatch(/rejected.*999/s);
  });
  it("falls back to the template after a second failure", async () => {
    const { go, generate } = setup(bad, bad, good);
    expect(await go()).toMatchObject({ source: "template", reason: "invalid", summary: expect.stringContaining("2 of 3 devices") });
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("explains a reply that was cut short, and an unreachable provider", async () => {
    expect(await setup(new ModelError("cut-short", 5, 1500), new ModelError("cut-short", 5, 1500)).go()).toMatchObject({ source: "template", reason: "cut-short", tokens: { output: 3000 } });
    expect(await setup(new Error("boom"), new Error("boom")).go()).toMatchObject({ source: "template", reason: "unavailable" });
  });
});

describe("AC-33 no API key", () => {
  it("uses the template and makes no call", async () => {
    const { go, store } = setup();
    expect(await go({ model: null })).toMatchObject({ source: "template", reason: "no-key", model: null });
    expect(store.callsOn("2026-03-18")).toBe(0);
    expect(createTextModel({ provider: "gemini", modelId: undefined, apiKey: undefined })).toBeNull();
  });
});

describe("AC-36 cache and limits", () => {
  it("reopens without a call, and regenerates on request", async () => {
    const { go, generate } = setup(good, { ...good, headline: "Second try" });
    await go();
    expect(await go()).toMatchObject({ cached: true, headline: "A calm week", tokens: { input: 100 } });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(await go({ force: true })).toMatchObject({ cached: false, headline: "Second try" });
  });
  it("misses when facts or model change", async () => {
    const { go, generate } = setup(good, good, good);
    await go();
    await go({ facts: { ...facts, devicesComplete: 1 } });
    await go({ model: { id: "test:other", generate } });
    expect(generate).toHaveBeenCalledTimes(3);
  });
  it("shares one call between simultaneous requests", async () => {
    const { go, generate } = setup(good);
    const [a, b] = await Promise.all([go(), go()]);
    expect(a.headline).toBe(b.headline);
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("caches a rejected reply, but not an outage", async () => {
    const rejected = setup(bad, bad);
    await rejected.go();
    expect(await rejected.go()).toMatchObject({ cached: true, reason: "invalid" });
    const outage = setup(new Error("x"), new Error("x"), good);
    await outage.go();
    expect(await outage.go()).toMatchObject({ source: "model", cached: false });
  });
  it("stops at the daily limit, counting retries, and keeps the last good report", async () => {
    const one = { limits: { ...limits, maxCallsPerDay: 1 } };
    const { go, generate } = setup(bad, good);
    expect(await go(one)).toMatchObject({ source: "template", reason: "limit", callsToday: 1, maxCallsPerDay: 1 });
    expect(generate).toHaveBeenCalledTimes(1);
    const kept = setup(good);
    await kept.go(one);
    expect(await kept.go({ ...one, force: true })).toMatchObject({ source: "model", cached: true, reason: "limit", headline: "A calm week" });
  });
});

describe("AC-30 the model has no tools", () => {
  const usage = { inputTokens: { total: 7, noCache: 7, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 3, text: 3, reasoning: undefined } };
  const reply = (text: string, unified: "stop" | "length" = "stop") =>
    new MockLanguageModelV4({ doGenerate: async () => ({ content: [{ type: "text", text }], finishReason: { unified, raw: undefined }, usage, warnings: [] }) });
  const request = { system: "s", prompt: "p", maxOutputTokens: 321, timeoutMs: 1000 };

  it("sends no tools, one attempt, and the output cap", async () => {
    const mock = reply(JSON.stringify(good));
    expect(await sdkTextModel("x", mock).generate(request)).toEqual({ output: good, inputTokens: 7, outputTokens: 3 });
    const call = mock.doGenerateCalls[0];
    expect(call?.tools ?? []).toEqual([]);
    expect(call?.maxOutputTokens).toBe(321);
    expect(mock.doGenerateCalls).toHaveLength(1);
  });
  it("reports unusable text and truncation with the tokens spent", async () => {
    await expect(sdkTextModel("x", reply("not json")).generate(request)).rejects.toMatchObject({ reason: "invalid", inputTokens: 7 });
    await expect(sdkTextModel("x", reply('{"headline":', "length")).generate(request)).rejects.toMatchObject({ reason: "cut-short", outputTokens: 3 });
  });
  it("has no route from the model code to the gateway", () => {
    for (const file of ["model", "narrate", "prompt", "facts"]) expect(readFileSync(`src/lib/llm/${file}.ts`, "utf8")).not.toMatch(/mcp|tools\s*:/i);
  });
  it("picks a default model per provider and honours MODEL_ID", () => {
    expect(createTextModel({ provider: "gemini", modelId: undefined, apiKey: "k" })?.id).toBe("gemini:gemini-3.8-flash");
    expect(createTextModel({ provider: "anthropic", modelId: undefined, apiKey: "k" })?.id).toBe("anthropic:claude-opus-5-6");
    expect(createTextModel({ provider: "anthropic", modelId: "claude-haiku-5-5", apiKey: "k" })?.id).toBe("anthropic:claude-haiku-5-5");
  });
});
