import { describe, expect, it, vi } from "vitest";
import type { EnergyDevice } from "@/lib/config/schema";
import { measureEnergy, mergeRows, readEnergy, toKwh, type SourceSeries } from "@/lib/history/energy";
import { HaError, type Gateway } from "@/lib/mcp/gateway";

const HOUR = 3_600_000;
const T0 = Date.parse("2026-03-02T05:00:00Z");
const row = (hour: number, change: number | null) => ({ start: T0 + hour * HOUR, end: T0 + (hour + 1) * HOUR, change });
const rows = (from: number, changes: (number | null)[]) => changes.map((c, i) => row(from + i, c));
const device = (extra: Partial<EnergyDevice> = {}): EnergyDevice => ({ id: "kiln", label: "Kiln", source: "energy", entityId: "sensor.demo_new", previous: [], gaps: [], ...extra });
const series = (entries: Record<string, SourceSeries>) => new Map(Object.entries(entries));
const span = (hours: number) => ({ startMs: T0, endMs: T0 + hours * HOUR });
const merged = (d: EnergyDevice, s: Record<string, SourceSeries>, since = T0) => mergeRows(d, series(s), since);

describe("AC-12 units", () => {
  it("normalizes to kWh and refuses to guess", () => {
    expect([toKwh(1500, "Wh"), toKwh(2, "kWh"), toKwh(0.5, "MWh"), toKwh(1, "m³"), toKwh(1, null)]).toEqual([1.5, 2, 500, null, null]);
  });
});

describe("AC-13 monthly reset", () => {
  it("adds up change and ignores any negative correction", () => {
    const r = merged(device(), { "sensor.demo_new": { unit: "Wh", rows: rows(0, [500, 700, 300, -900, 500]) } });
    const m = measureEnergy(r, span(5));
    expect(m.kwh).toBeCloseTo(2);
    expect(m.coverage).toBeCloseTo(0.8);
  });
});

describe("AC-14 merged history", () => {
  const d = device({ previous: [{ entityId: "sensor.demo_old", until: new Date(T0 + 2.5 * HOUR).toISOString() }] });
  it("switches at until and counts an overlap once", () => {
    const r = merged(d, {
      "sensor.demo_old": { unit: "Wh", rows: rows(0, [1000, 1000, 1000, 1000, 1000]) },
      "sensor.demo_new": { unit: "kWh", rows: rows(1, [5, 5, 2, 2]) },
    });
    expect(r.map((x) => x.kwh)).toEqual([1, 1, 1, 2, 2]);
    expect(new Set(r.map((x) => x.startMs)).size).toBe(5);
  });
  it("chains several older IDs in date order, whatever the config order", () => {
    const chain = device({
      previous: [
        { entityId: "sensor.demo_b", until: new Date(T0 + 2 * HOUR).toISOString() },
        { entityId: "sensor.demo_a", until: new Date(T0 + HOUR).toISOString() },
      ],
    });
    const same = (n: number): SourceSeries => ({ unit: "kWh", rows: rows(0, [n, n, n]) });
    expect(merged(chain, { "sensor.demo_a": same(1), "sensor.demo_b": same(2), "sensor.demo_new": same(3) }).map((x) => x.kwh)).toEqual([1, 2, 3]);
  });
});

describe("AC-15 first row of a new sensor", () => {
  it("is missing history, not zero use", () => {
    const r = merged(device(), { "sensor.demo_new": { unit: "kWh", rows: rows(5, [0, 1, 1]) } });
    expect(r).toHaveLength(2);
    expect(measureEnergy(r, span(10)).coverage).toBeCloseTo(0.2);
  });
  it("keeps a genuine zero at the start of the requested range", () => {
    expect(merged(device(), { "sensor.demo_new": { unit: "kWh", rows: rows(0, [0, 1]) } })).toHaveLength(2);
  });
});

describe("AC-16 flat meters", () => {
  const measure = (changes: (number | null)[]) => measureEnergy(merged(device(), { "sensor.demo_new": { unit: "kWh", rows: rows(0, changes) } }), span(changes.length));
  it("withholds the total of a week that never moved", () => {
    expect(measure([0, 0, 0, 0])).toMatchObject({ kwh: null, flat: true });
  });
  it("measures the longest quiet stretch", () => {
    expect(measure([1, 0, 0, 0, 1, 0, 1])).toMatchObject({ kwh: 3, flat: false, longestFlatHours: 3 });
  });
  it("lets a quiet stretch run across missing hours", () => {
    expect(measure([1, 0, null, null, 0, 1]).longestFlatHours).toBe(4);
  });
  it("has no total without any rows", () => {
    expect(measureEnergy([], span(4))).toMatchObject({ kwh: null, coverage: 0, flat: false });
  });
});

describe("AC-12 reading from the gateway", () => {
  const gatewayWith = (statistics: Gateway["statistics"]) => ({ statistics: vi.fn(statistics) }) as unknown as Gateway & { statistics: ReturnType<typeof vi.fn> };
  const weeks = [span(168), { startMs: T0 - 168 * HOUR, endMs: T0 }];

  it("asks for hourly change, one week per call, and at most 25 IDs", async () => {
    const devices = Array.from({ length: 30 }, (_, i) => device({ id: `d${i}`, entityId: `sensor.demo_${i}` }));
    const gateway = gatewayWith(async () => ({ entities: [], timezone: "UTC" }));
    await readEnergy(gateway, devices, weeks);
    expect(gateway.statistics).toHaveBeenCalledTimes(4);
    expect(gateway.statistics.mock.calls[0]?.[0]).toMatchObject({ source: "statistics", period: "hour", statistic_types: ["change"], limit: 1000, start_time: "2026-02-23T05:00:00.000Z" });
  });

  it("reports an unknown unit and a truncated answer", async () => {
    const gateway = gatewayWith(async (args) => ({
      timezone: "UTC",
      entities: args.entity_ids.map((entity_id) => ({ entity_id, statistics: rows(0, [1]), unit_of_measurement: entity_id.endsWith("odd") ? "m³" : "kWh", has_more: entity_id.endsWith("long") })),
    }));
    const result = await readEnergy(gateway, [device({ id: "odd", entityId: "sensor.demo_odd" }), device({ id: "long", entityId: "sensor.demo_long" })], [span(168)]);
    expect(result.get("odd")).toMatchObject({ rows: [], problem: expect.stringContaining("unit") });
    expect(result.get("long")?.problem).toMatch(/cut short/);
  });

  it("turns a tool error into a device problem but lets a lost connection through", async () => {
    const failing = (kind: "tool" | "connection") => gatewayWith(async () => Promise.reject(new HaError(kind, "nope")));
    expect((await readEnergy(failing("tool"), [device()], [span(168)])).get("kiln")?.problem).toMatch(/nope/);
    await expect(readEnergy(failing("connection"), [device()], [span(168)])).rejects.toThrow("nope");
  });
});
