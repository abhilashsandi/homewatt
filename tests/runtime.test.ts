import { describe, expect, it, vi } from "vitest";
import type { RuntimeDevice } from "@/lib/config/schema";
import { integrateRows, readRuntime, summarizeRuntime } from "@/lib/history/runtime";
import type { Gateway } from "@/lib/mcp/gateway";

const HOUR = 3_600_000;
const T0 = Date.parse("2026-03-02T05:00:00Z");
const span = (hours: number) => ({ startMs: T0, endMs: T0 + hours * HOUR });
const device = (extra: Partial<RuntimeDevice> = {}): RuntimeDevice => ({ id: "fan", label: "Fan", source: "runtime", entityId: "fan.demo", activeStates: ["on"], watts: null, gaps: [], ...extra });
const climate = device({ entityId: "climate.demo", attribute: "hvac_action", activeStates: ["heating", "cooling"] });
const row = (hour: number, state: string, action?: string | null) => ({ state, last_updated: new Date(T0 + hour * HOUR).toISOString(), attributes: action === undefined ? {} : { hvac_action: action } });

describe("AC-17 state runtime", () => {
  const states = (s: Record<string, number>) => Object.fromEntries(Object.entries(s).map(([k, h]) => [k, { duration_s: h * 3600 }]));
  it("adds up every active state from the summary", () => {
    const d = device({ activeStates: ["on", "playing"] });
    expect(summarizeRuntime(states({ on: 3, playing: 2, off: 5 }), d, span(10))).toEqual({ hours: 5, coverage: 1 });
  });
  it("asks for one entity with summary", async () => {
    const stateSummary = vi.fn(async () => ({ timezone: "UTC", entities: [{ entity_id: "fan.demo", summary: { states: states({ on: 4, off: 164 }) } }] }));
    const result = await readRuntime({ stateSummary } as unknown as Gateway, device(), span(168), "UTC");
    expect(result).toEqual({ hours: 4, coverage: 1 });
    expect(stateSummary).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ source: "history", entity_ids: ["fan.demo"], limit: 1000 }));
  });
});

describe("AC-18 attribute runtime", () => {
  it("integrates the time between changes", () => {
    const rows = [row(0, "heat", "idle"), row(2, "heat", "heating"), row(3, "heat", "heating"), row(5, "heat", "idle"), row(8, "cool", "cooling")];
    expect(integrateRows(rows, climate, span(10))).toEqual({ activeMs: 5 * HOUR, knownMs: 10 * HOUR });
  });
  it("ignores time outside the window", () => {
    expect(integrateRows([row(-5, "heat", "heating"), row(20, "heat", "idle")], climate, span(10)).activeMs).toBe(10 * HOUR);
  });
  it("pages through each local day, oldest first, with attributes", async () => {
    const day = [row(0, "heat", "heating"), row(6, "heat", "idle"), row(12, "heat", "heating")];
    const stateRows = vi.fn(async ({ offset = 0, start_time }: { offset?: number; start_time: string }) => {
      const shift = Date.parse(start_time) - T0;
      const page = day.slice(offset, offset + 2).map((r) => ({ ...r, last_updated: new Date(Date.parse(r.last_updated) + shift).toISOString() }));
      const more = offset + 2 < day.length;
      return { timezone: "UTC", entities: [{ entity_id: "climate.demo", states: page, has_more: more, next_offset: more ? offset + 2 : null }] };
    });
    const result = await readRuntime({ stateRows } as unknown as Gateway, climate, span(48), "America/New_York");
    expect(result).toEqual({ hours: 36, coverage: 1 });
    expect(stateRows).toHaveBeenCalledTimes(4);
    expect(stateRows.mock.calls[0]?.[0]).toMatchObject({ entity_ids: ["climate.demo"], order: "asc", minimal_response: false, significant_changes_only: false });
  });
});

describe("AC-19 unknown time", () => {
  it("does not count unavailable, unknown or purged time as off", () => {
    const result = summarizeRuntime({ on: { duration_s: 3600 }, off: { duration_s: 3 * 3600 }, unavailable: { duration_s: 4 * 3600 }, unknown: { duration_s: 3600 } }, device(), span(10));
    expect(result).toEqual({ hours: 1, coverage: 0.4 });
  });
  it("treats rows before the first record, bad states and a missing attribute as unknown", () => {
    const rows = [row(2, "heat", "heating"), row(4, "unavailable"), row(5, "heat", null), row(6, "off"), row(8, "heat", "idle")];
    expect(integrateRows(rows, climate, span(10))).toEqual({ activeMs: 2 * HOUR, knownMs: 6 * HOUR });
  });
  it("has no hours at all when nothing is known", () => {
    expect(summarizeRuntime({}, device(), span(10))).toEqual({ hours: null, coverage: 0 });
  });
});
