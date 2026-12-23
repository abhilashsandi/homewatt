import { describe, expect, it } from "vitest";
import { analyze, soFar, type DeviceInput, type Measure } from "@/lib/analysis/analyze";
import { parseHomeConfig } from "@/lib/config/schema";
import { previousWeeks, weekOf } from "@/lib/time/weeks";

const NY = "America/New_York";
const week = weekOf(Date.parse("2026-03-12T12:00:00Z"), NY, "monday");
const before = previousWeeks(week, 4, NY);
const m = (value: number | null, extra: Partial<Measure> = {}): Measure => ({ value, coverage: value === null ? 0 : 1, flat: false, longestFlatHours: 0, ...extra });
const input = (report: Measure, baseline: (Measure | null)[], problem?: string): DeviceInput => ({ report, baseline, ...(problem && { problem }) });

const kiln = { id: "kiln", label: "Kiln", source: "energy", entityId: "sensor.demo_kiln" };
const pump = { id: "pump", label: "Pump", source: "energy", entityId: "sensor.demo_pump" };
const console_ = { id: "console", label: "Console", source: "runtime", entityId: "switch.demo_console", activeStates: ["on"], watts: 200 };
const heat = { id: "heat", label: "Heat", source: "runtime", entityId: "climate.demo", attribute: "hvac_action", activeStates: ["heating"] };

function run(devices: object[], inputs: Record<string, DeviceInput>, extra: object = {}) {
  return analyze({ config: parseHomeConfig({ devices, ...extra }), timezone: NY, week, baselineWeeks: before, inputs: new Map(Object.entries(inputs)) });
}
const four = (v: number) => [m(v), m(v), m(v), m(v)];
const kinds = (a: ReturnType<typeof run>) => a.notes.map((n) => n.kind);

describe("AC-25 ranking", () => {
  const all = {
    kiln: input(m(10), four(10)),
    pump: input(m(30), four(30)),
    console: input(m(100), four(100)),
    heat: input(m(50), four(50)),
  };
  it("ranks kWh devices together, labels estimates and keeps hours apart", () => {
    const a = run([kiln, pump, console_, heat], all);
    expect(a.top.map((d) => [d.id, d.value, d.estimated])).toEqual([["pump", 30, false], ["console", 20, true], ["kiln", 10, false]]);
    expect(a.top[1]).toMatchObject({ unit: "kwh", hours: 100 });
    expect(a.runtime.map((d) => [d.id, d.unit, d.value])).toEqual([["heat", "hours", 50]]);
    expect(a.trackedKwh).toBe(60);
  });
  it("keeps the top N and sums up the rest", () => {
    const a = run([kiln, pump, console_, heat], all, { topN: 1 });
    expect(a.top.map((d) => d.id)).toEqual(["pump"]);
    expect(a.others).toEqual({ count: 2, kwh: 30 });
  });
});

describe("AC-26 baseline", () => {
  it("is the median of usable weeks", () => {
    expect(run([kiln], { kiln: input(m(10), [m(8), m(100), m(9), m(10)]) }).devices[0]).toMatchObject({ usual: 9.5, baselineWeeks: 4 });
  });
  it("skips incomplete, flat, missing and gap weeks", () => {
    const withGap = { ...kiln, gaps: [{ from: "2026-02-08", to: "2026-02-09" }] };
    const a = run([withGap], { kiln: input(m(10), [m(10), m(99, { coverage: 0.89 }), m(null, { flat: true, coverage: 1 }), m(500)]) });
    expect(a.devices[0]).toMatchObject({ usual: null, baselineWeeks: 1 });
  });
  it("counts gap dates inclusively, in local time", () => {
    const touching = { ...kiln, gaps: [{ from: "2026-03-01", to: "2026-03-02" }] };
    const outside = { ...kiln, gaps: [{ from: "2026-02-01", to: "2026-02-08" }] };
    const data = { kiln: input(m(10), four(10)) };
    expect(run([touching], data).devices[0]?.baselineWeeks).toBe(2);
    expect(run([outside], data).devices[0]?.baselineWeeks).toBe(4);
  });
});

describe("AC-27 spikes", () => {
  const spikes = (value: number, usual: number, device: object = kiln, extra: Partial<Measure> = {}) =>
    run([device], { [(device as { id: string }).id]: input(m(value, extra), four(usual)) }).spikes.map((d) => d.id);
  it("needs both the ratio and the minimum difference", () => {
    expect(spikes(15, 10)).toEqual(["kiln"]);
    expect(spikes(14.9, 10)).toEqual([]);
    expect(spikes(3, 1.5)).toEqual([]);
    expect(spikes(12.5, 10)).toEqual([]);
  });
  it("uses hours for runtime-only devices and kWh for devices with watts", () => {
    expect(spikes(6, 2, heat)).toEqual(["heat"]);
    expect(spikes(4, 2, heat)).toEqual([]);
    expect(spikes(12, 4, console_)).toEqual([]);
    expect(spikes(30, 10, console_)).toEqual(["console"]);
  });
  it("can flag a device that is usually off", () => {
    const a = run([heat], { heat: input(m(8), four(0)) });
    expect(a.spikes[0]).toMatchObject({ usual: 0, ratio: null });
  });
  it("does not test an incomplete week", () => {
    expect(spikes(50, 10, kiln, { coverage: 0.8 })).toEqual([]);
  });
  it("flags nothing below minBaselineWeeks and says so", () => {
    const a = run([kiln], { kiln: input(m(100), [m(1), m(1), null, null]) });
    expect(a.spikes).toEqual([]);
    expect(a.notes.find((n) => n.kind === "baseline")?.text).toMatch(/not enough history.*2 of the 3/i);
  });
});

describe("AC-21 building a runtime baseline", () => {
  it("counts this week towards it", () => {
    const text = (weeks: (Measure | null)[]) => run([heat], { heat: input(m(5), weeks) }).notes.find((n) => n.kind === "baseline")?.text;
    expect(text([m(5), null, null, null])).toMatch(/building baseline, week 2 of 4/i);
    expect(text([null, null, null, null])).toMatch(/week 1 of 4/i);
    expect(text([m(5), m(5), m(5), null])).toBeUndefined();
  });
});

describe("AC-28 costs", () => {
  const data = { kiln: input(m(10), four(10)), heat: input(m(5), four(5)) };
  it("are absent without a price", () => {
    const a = run([kiln, heat], data);
    expect(a.trackedCost).toBeNull();
    expect(a.devices.every((d) => d.cost === null)).toBe(true);
  });
  it("cover kWh devices only", () => {
    const a = run([kiln, heat], data, { pricePerKwh: 0.3 });
    expect(a.trackedCost).toBeCloseTo(3);
    expect(a.devices.map((d) => d.cost)).toEqual([expect.closeTo(3), null]);
  });
});

describe("AC-29 coverage", () => {
  it("counts devices with data and with complete data", () => {
    const a = run([kiln, pump, heat], { kiln: input(m(10), four(10)), pump: input(m(5, { coverage: 0.5 }), four(5)), heat: input(m(null), []) });
    expect(a.coverage).toEqual({ configured: 3, reporting: 2, complete: 1 });
  });
});

describe("AC-16 data-quality notes", () => {
  it("calls a flat week possible missing data", () => {
    const a = run([kiln], { kiln: input(m(null, { flat: true, coverage: 1, longestFlatHours: 168 }), four(10)) });
    expect(a.notes[0]).toMatchObject({ kind: "flat", deviceId: "kiln" });
    expect(a.notes[0]?.text).toMatch(/possible missing data/i);
    expect(a.top).toEqual([]);
  });
  it("notes a quiet stretch only when it is unusual for the device", () => {
    const quiet = (usual: number, now: number) => kinds(run([kiln], { kiln: input(m(5, { longestFlatHours: now }), [1, 2, 3, 4].map(() => m(5, { longestFlatHours: usual }))) }));
    expect(quiet(5, 60)).toContain("quiet");
    expect(quiet(5, 40)).not.toContain("quiet");
    expect(quiet(40, 60)).not.toContain("quiet");
  });
});

describe("AC-19 incomplete weeks", () => {
  it("are noted with their coverage", () => {
    const a = run([kiln], { kiln: input(m(5, { coverage: 0.6 }), four(5)) });
    expect(a.devices[0]?.complete).toBe(false);
    expect(a.notes.find((n) => n.kind === "coverage")?.text).toMatch(/60%/);
  });
  it("include gaps, missing data and read problems", () => {
    const gap = { ...kiln, gaps: [{ from: "2026-03-10", to: "2026-03-11", note: "Offline" }] };
    expect(run([gap], { kiln: input(m(5), four(5)) }).notes.find((n) => n.kind === "gap")?.text).toMatch(/Offline/);
    expect(kinds(run([kiln], { kiln: input(m(null), four(5)) }))).toContain("no-data");
    expect(kinds(run([kiln], { kiln: input(m(null), [], "Its unit is odd.") }))).toEqual(["problem"]);
  });
});

describe("AC-23 so far", () => {
  it("carries values without any baseline or spike", () => {
    const config = parseHomeConfig({ devices: [kiln, console_, heat] });
    const rows = soFar(config, new Map([["kiln", m(99)], ["console", m(10)], ["heat", m(null)]]));
    expect(rows).toEqual([
      { id: "kiln", label: "Kiln", unit: "kwh", value: 99, estimated: false },
      { id: "console", label: "Console", unit: "kwh", value: 2, estimated: true },
      { id: "heat", label: "Heat", unit: "hours", value: null, estimated: false },
    ]);
  });
});
