import { describe, expect, it, vi } from "vitest";
import example from "../homewatt.config.example.json";
import { createRedactor } from "@/lib/config/redact";
import { parseHomeConfig } from "@/lib/config/schema";
import { DEMO_NOW, demoConnector, demoModel, seedDemoStore } from "@/lib/demo/demo";
import type { Connector } from "@/lib/mcp/gateway";
import { BadWeekError, createService, type ServiceDeps } from "@/lib/report/service";
import { memoryStore, type Store } from "@/lib/store/store";

const config = parseHomeConfig(example);
function demo(extra: Partial<ServiceDeps> = {}, seeded = true) {
  const store: Store = memoryStore();
  if (seeded) seedDemoStore(store, config);
  const deps: ServiceDeps = { config, connect: demoConnector(), redact: createRedactor([]), store, model: demoModel, now: () => DEMO_NOW, dryRun: true, ...extra };
  return { store: deps.store, service: createService(deps) };
}
const kindsFor = (r: Awaited<ReturnType<ReturnType<typeof createService>["report"]>>, id: string) => r.notes.filter((n) => n.deviceId === id).map((n) => n.kind);
const find = (r: Awaited<ReturnType<ReturnType<typeof createService>["report"]>>, id: string) => {
  const d = r.devices.find((x) => x.id === id);
  if (!d) throw new Error(id);
  return d;
};

describe("AC-41 dry-run fixtures", () => {
  it("show every situation the report handles, on a fixed clock", async () => {
    const r = await demo().service.report({});
    expect(r).toMatchObject({ dryRun: true, timezone: "America/New_York", week: { start: "2026-03-09", end: "2026-03-15", hours: 168 }, generatedAt: new Date(DEMO_NOW).toISOString() });

    expect(r.spikes.map((d) => d.id)).toEqual(["ev_charger"]);
    expect(find(r, "ev_charger").ratio).toBeGreaterThan(2);

    const normal = find(r, "water_heater");
    expect(normal).toMatchObject({ complete: true, spike: false, baselineWeeks: 4 });
    expect(normal.ratio).toBeCloseTo(1, 1);

    expect(kindsFor(r, "dishwasher")).toEqual(["merged"]);
    expect(find(r, "dishwasher")).toMatchObject({ complete: true, baselineWeeks: 4 });
    expect(find(r, "dishwasher").ratio).toBeCloseTo(1, 1);

    expect(find(r, "greenhouse_heater")).toMatchObject({ baselineWeeks: 3, usual: expect.any(Number) });
    expect(kindsFor(r, "aquarium")).toEqual(["flat"]);
    expect(find(r, "aquarium").value).toBeNull();

    const wh = find(r, "dehumidifier");
    expect(wh).toMatchObject({ complete: true, baselineWeeks: 4 });
    expect(wh.value).toBeGreaterThan(5);
    expect(wh.value).toBeLessThan(15);

    expect(find(r, "game_console")).toMatchObject({ unit: "kwh", estimated: true, baselineWeeks: 4 });
    expect(r.runtime.map((d) => d.id).sort()).toEqual(["heat_pump", "workshop_fan"]);
    expect(find(r, "heat_pump").coverage).toBeLessThan(1);
    expect(r.notes.find((n) => n.deviceId === "workshop_fan")?.text).toMatch(/week 2 of 4/);
  });

  it("AC-23 shows the current week separately", async () => {
    const r = await demo().service.report({});
    expect(r.soFar.start).toBe("2026-03-16");
    expect(r.soFar.rows.find((x) => x.id === "ev_charger")?.value).toBeGreaterThan(0);
    expect(r.soFar.rows).toHaveLength(config.devices.length);
  });

  it("uses the fixture model, whose reply passes the real checks", async () => {
    const r = await demo().service.report({});
    expect(r.narrative).toMatchObject({ source: "model", reason: null });
    expect(r.narrative.suggestions.length).toBeGreaterThan(0);
  });
});

describe("AC-34 local placeholders", () => {
  it("fills entity IDs only after the model has replied", async () => {
    const generate = vi.fn(demoModel.generate);
    const r = await demo({ model: { id: "spy", generate } }).service.report({});
    expect(JSON.stringify(generate.mock.calls)).not.toMatch(/sensor\.|switch\.|climate\.|fan\.demo/);
    const yaml = r.narrative.suggestions.map((s) => s.yaml).join("\n");
    expect(yaml).toContain("sensor.demo_aquarium_energy");
    expect(yaml).not.toMatch(/<\w+>/);
  });
});

describe("AC-24 week choice", () => {
  it("reports an earlier week and refuses an impossible one", async () => {
    const { service } = demo();
    const r = await service.report({ week: "2026-03-02" });
    expect(r.week).toEqual({ start: "2026-03-02", end: "2026-03-08", hours: 167 });
    expect(r.spikes).toEqual([]);
    expect(r.weeks[0]).toEqual({ start: "2026-03-09", end: "2026-03-15" });
    await expect(service.report({ week: "2026-03-16" })).rejects.toBeInstanceOf(BadWeekError);
  });
});

describe("AC-20 runtime snapshots", () => {
  it("are saved once a week is complete and outlive the purge", async () => {
    const { service, store } = demo({}, false);
    const first = await service.report({});
    expect(find(first, "game_console").baselineWeeks).toBe(0);
    const DAY = 86_400_000;
    const later = createService({ config, connect: demoConnector(DEMO_NOW + 21 * DAY), redact: (t) => t, store, model: null, now: () => DEMO_NOW + 21 * DAY, dryRun: true });
    const again = await later.report({ week: "2026-03-09" });
    expect(find(again, "game_console").hours).toBe(find(first, "game_console").hours);
    expect(kindsFor(await later.report({}), "game_console")).not.toContain("no-data");
  });
  it("can be saved without building a report", async () => {
    const { service, store } = demo({ model: null }, false);
    const { week, saved } = await service.snapshot();
    expect(week.start).toBe("2026-03-09");
    expect(saved.map((s) => s.label)).toEqual(["Game console", "Heat pump", "Workshop fan"]);
    expect(saved[2]?.snapshot).toEqual({ hours: 8, coverage: 1 });
    expect(store.callsOn("2026-03-18")).toBe(0);
  });
  it("never include the unfinished week", async () => {
    const saved: string[] = [];
    const store = memoryStore();
    const spy = { ...store, saveSnapshot: (k: string, v: Parameters<Store["saveSnapshot"]>[1]) => (saved.push(k), store.saveSnapshot(k, v)) };
    await demo({ store: spy }).service.report({});
    expect(saved.length).toBeGreaterThan(0);
    for (const key of saved) expect((JSON.parse(key) as number[]).at(-1)).toBeLessThanOrEqual(DEMO_NOW);
  });
});

describe("AC-11 partial failures", () => {
  const broken = (match: (args: Record<string, unknown>) => boolean, how: "tool" | "throw"): Connector => async () => {
    const real = await demoConnector()();
    return {
      ...real,
      callTool: async (name, args) => {
        if (!match(args)) return real.callTool(name, args);
        if (how === "throw") throw new Error("socket closed");
        return { isError: true, content: [{ type: "text", text: "Recorder is busy" }] };
      },
    };
  };
  it("keep the rest of the report when one device cannot be read", async () => {
    const r = await demo({ connect: broken((a) => JSON.stringify(a).includes("climate."), "tool") }).service.report({ week: "2026-03-09" });
    expect(r.notes.find((n) => n.deviceId === "heat_pump" && n.kind === "problem")?.text).toMatch(/Recorder is busy/);
    expect(r.spikes).toHaveLength(1);
  });
  it("stop the report when the connection is lost", async () => {
    await expect(demo({ connect: broken(() => true, "throw") }).service.report({})).rejects.toMatchObject({ kind: "connection" });
  });
});

describe("AC-22 timezone source", () => {
  it("prefers the config and notes a mismatch", async () => {
    const r = await demo({ config: { ...config, timezone: "Europe/Berlin" } }).service.report({});
    expect(r.timezone).toBe("Europe/Berlin");
    expect(r.notes[0]).toMatchObject({ kind: "timezone", deviceId: null });
  });
});

describe("AC-36 reopening mid-week", () => {
  it("does not call the model again when only the current week moved on", async () => {
    const generate = vi.fn(demoModel.generate);
    let now = DEMO_NOW;
    const { service } = demo({ model: { id: "spy", generate }, now: () => now });
    await service.report({});
    now += 3_600_000;
    expect((await service.report({})).narrative.cached).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
    await service.report({ force: true });
    expect(generate).toHaveBeenCalledTimes(2);
  });
});
