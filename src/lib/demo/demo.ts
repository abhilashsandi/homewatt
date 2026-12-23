// Invented data for the dry run and the tests. The clock is fixed, so nothing here depends on today.
import { Temporal } from "temporal-polyfill";
import type { HomeConfig } from "@/lib/config/schema";
import type { Facts } from "@/lib/llm/facts";
import type { TextModel } from "@/lib/llm/model";
import type { Connector } from "@/lib/mcp/gateway";
import { templateNarrative } from "@/lib/llm/template";
import { snapshotKey, type Store } from "@/lib/store/store";
import { lastCompleteWeek, previousWeeks, splitLocalDays, weekOf } from "@/lib/time/weeks";

export const DEMO_NOW = Date.parse("2026-03-18T15:00:00Z");
const TZ = "America/New_York";
const HOUR = 3_600_000;
const PURGE_MS = 10 * 24 * HOUR;
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

type Meter = {
  unit: string;
  weekly: number;
  /** Exact totals for some weeks, by first local date. */
  weeks?: Record<string, number>;
  days: number[];
  hours: number[];
  from?: string;
  to?: string;
  offline?: [string, string];
  frozenFrom?: string;
};

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

const METERS: Record<string, Meter> = {
  // The spike: charged far more than usual in the reported week.
  "sensor.demo_ev_charger_energy": { unit: "kWh", weekly: 28, weeks: { "2026-03-09": 61.4 }, days: [1, 3, 5], hours: [1, 2, 3, 4] },
  // A normal week.
  "sensor.demo_water_heater_energy": { unit: "kWh", weekly: 38, days: ALL_DAYS, hours: [6, 7, 18, 19, 20] },
  // A replaced sensor. The old one keeps reporting after the change, which must not be counted twice.
  "sensor.demo_dishwasher_old_energy": { unit: "kWh", weekly: 5.6, days: [2, 4, 6, 7], hours: [20, 21], to: "2026-03-03T00:00:00Z" },
  "sensor.demo_dishwasher_energy": { unit: "kWh", weekly: 5.6, days: [2, 4, 6, 7], hours: [20, 21], from: "2026-02-25T15:00:00Z" },
  // A gap in one baseline week.
  "sensor.demo_greenhouse_heater_energy": { unit: "kWh", weekly: 22, days: ALL_DAYS, hours: range(0, 6), offline: ["2026-02-17T05:00:00Z", "2026-02-20T05:00:00Z"] },
  // A Wh meter that starts again from zero every month.
  "sensor.demo_dehumidifier_energy_this_month": { unit: "Wh", weekly: 9400, days: ALL_DAYS, hours: range(10, 17) },
  // An integration that died: the meter still answers, but never moves.
  "sensor.demo_aquarium_energy": { unit: "kWh", weekly: 5, days: ALL_DAYS, hours: range(0, 24), frozenFrom: "2026-03-08T04:00:00Z" },
};

const local = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(TZ);

/** A small, repeatable wobble so weeks are similar but not identical. */
const wobble = (weekStartMs: number) => 1 + 0.04 * Math.sin(weekStartMs / (7 * 24 * HOUR));

function statistics(id: string, startMs: number, endMs: number) {
  const meter = METERS[id];
  if (!meter) return { entity_id: id, statistics: [], unit_of_measurement: null, has_more: false };
  const at = (iso: string | undefined, fallback: number) => (iso ? Date.parse(iso) : fallback);
  const [from, to] = [at(meter.from, -Infinity), at(meter.to, Infinity)];
  const rows: { start: number; end: number; change: number; state: number }[] = [];
  let month = 0;
  let state = 0;
  for (let ms = Math.ceil(startMs / HOUR) * HOUR; ms < endMs; ms += HOUR) {
    if (ms < from || ms >= to) continue;
    if (meter.offline && ms >= Date.parse(meter.offline[0]) && ms < Date.parse(meter.offline[1])) continue;
    const time = local(ms);
    const week = weekOf(ms, TZ, "monday");
    const total = meter.weeks?.[week.start] ?? meter.weekly * wobble(week.startMs);
    const running = meter.days.includes(time.dayOfWeek) && meter.hours.includes(time.hour) && ms !== from && ms < at(meter.frozenFrom, Infinity);
    const change = running ? total / (meter.days.length * meter.hours.length) : 0;
    if (time.month !== month) [month, state] = [time.month, 0];
    state += change;
    rows.push({ start: ms, end: ms + HOUR, change, state });
  }
  return { entity_id: id, statistics: rows.slice(0, 1000), unit_of_measurement: meter.unit, has_more: rows.length > 1000 };
}

type Segment = { hour: number; state: string; action?: string };
const DAILY: Record<string, (weekday: number) => Segment[]> = {
  "switch.demo_game_console": (weekday) => [{ hour: 0, state: "off" }, { hour: 19, state: "on" }, { hour: weekday >= 5 ? 23 : 21, state: "off" }],
  "fan.demo_workshop": (weekday) => (weekday >= 6 ? [{ hour: 0, state: "off" }, { hour: 10, state: "on" }, { hour: 14, state: "off" }] : [{ hour: 0, state: "off" }]),
  "climate.demo_heat_pump": (weekday) => [
    { hour: 0, state: "heat", action: "idle" },
    ...range(5, 9).flatMap((hour) => [{ hour, state: "heat", action: "heating" }, { hour: hour + 0.5, state: "heat", action: "idle" }]),
    ...(weekday === 3 ? [{ hour: 11, state: "unavailable" }, { hour: 15, state: "heat", action: "idle" }] : []),
    ...range(17, 23).flatMap((hour) => [{ hour, state: "heat", action: "heating" }, { hour: hour + 0.75, state: "heat", action: "idle" }]),
  ],
};

function stateRows(id: string, startMs: number, endMs: number, nowMs: number) {
  const daily = DAILY[id];
  const since = Math.max(startMs, nowMs - PURGE_MS);
  const until = Math.min(endMs, nowMs);
  if (!daily || since >= until) return [];
  const dayStart = local(since).startOfDay().epochMilliseconds;
  const all = splitLocalDays(dayStart, until, TZ).flatMap((day) =>
    daily(local(day.startMs).dayOfWeek).map((s) => ({ ms: day.startMs + s.hour * HOUR, state: s.state, attributes: s.action ? { hvac_action: s.action } : {} })),
  );
  // Like the recorder, start with the state at the beginning of the window.
  const first = all.filter((r) => r.ms <= since).at(-1);
  return [...(first ? [{ ...first, ms: since }] : []), ...all.filter((r) => r.ms > since && r.ms < until)];
}

function summary(rows: ReturnType<typeof stateRows>, endMs: number) {
  const states: Record<string, { periods: number; duration_s: number }> = {};
  rows.forEach((row, i) => {
    const entry = (states[row.state] ??= { periods: 0, duration_s: 0 });
    entry.periods++;
    entry.duration_s += ((rows[i + 1]?.ms ?? endMs) - row.ms) / 1000;
  });
  return { states };
}

const DISCOVERABLE = [...Object.keys(METERS).filter((id) => !id.includes("_old_")), "sensor.demo_dehumidifier_energy_today", "sensor.demo_porch_energy_price"];
const friendlyName = (id: string) => (id.split(".")[1] ?? id).replace(/^demo_/, "").replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

/** Stands in for ha-mcp, in the same response format, below the gateway's own checks. */
export function demoConnector(nowMs = DEMO_NOW): Connector {
  const respond = (tool: string, args: Record<string, unknown>): object => {
    if (tool === "ha_search") return { entities: DISCOVERABLE.map((entity_id) => ({ entity_id, friendly_name: friendlyName(entity_id) })), entity_has_more: false };
    if (tool === "ha_get_state") {
      const states = (args.entity_id as string[]).map((id) => {
        const attributes = id.endsWith("_price") ? { unit_of_measurement: "USD/kWh" } : { device_class: "energy", state_class: "total_increasing", unit_of_measurement: METERS[id]?.unit ?? "Wh" };
        return [id, { state: "1", attributes: { ...attributes, friendly_name: friendlyName(id) } }];
      });
      return { states: Object.fromEntries(states) as object };
    }
    const ids = args.entity_ids as string[];
    const startMs = Date.parse(args.start_time as string);
    const endMs = Math.min(Date.parse(args.end_time as string), nowMs);
    if (args.source === "statistics") return { entities: ids.map((id) => statistics(id, startMs, endMs)) };
    const [offset, limit] = [(args.offset as number | undefined) ?? 0, args.limit as number];
    return {
      entities: ids.map((entity_id) => {
        const rows = stateRows(entity_id, startMs, endMs, nowMs);
        if (args.summary) return { entity_id, summary: summary(rows, endMs) };
        const page = rows.slice(offset, offset + limit).map(({ ms, ...row }) => ({ ...row, last_updated: new Date(ms).toISOString() }));
        const has_more = offset + limit < rows.length;
        return { entity_id, states: page, has_more, next_offset: has_more ? offset + limit : null };
      }),
    };
  };
  return async () => ({
    callTool: async (tool, args) => ({
      content: [{ type: "text", text: JSON.stringify({ data: { success: true, ...respond(tool, args) }, metadata: { home_assistant_timezone: TZ } }) }],
    }),
    close: async () => {},
  });
}

const SAVED_HOURS: Record<string, { hours: number; weeks: number }> = {
  game_console: { hours: 19.5, weeks: 8 },
  heat_pump: { hours: 46, weeks: 8 },
  // Only one earlier week, so its baseline is still being built.
  workshop_fan: { hours: 7.5, weeks: 1 },
};

export function seedDemoStore(store: Store, config: HomeConfig) {
  const weeks = previousWeeks(lastCompleteWeek(DEMO_NOW, TZ, config.weekStartsOn), 8, TZ);
  for (const device of config.devices) {
    const saved = SAVED_HOURS[device.id];
    if (device.source !== "runtime" || !saved) continue;
    for (const week of weeks.slice(0, saved.weeks)) store.saveSnapshot(snapshotKey(device, week), { hours: saved.hours * wobble(week.startMs), coverage: 1 });
  }
}

/** A canned model. It sees only the prompt, like a real one, and its reply goes through the same checks. */
export const demoModel: TextModel = {
  id: "demo:fixture",
  async generate({ prompt }) {
    const facts = JSON.parse(/<facts>([\s\S]*)<\/facts>/.exec(prompt)?.[1] ?? "") as Facts;
    const base = templateNarrative(facts);
    const spike = facts.spikes[0];
    const output =
      spike && "kwh" in spike && spike.ratio
        ? {
            ...base,
            headline: `${spike.label} had a big week. The rest looked normal.`,
            summary: `${spike.label} used ${spike.kwh} kWh, about ${spike.ratio} times its usual ${"usualKwh" in spike ? spike.usualKwh : ""} kWh. Together, the ${facts.devicesReporting} devices that reported used ${facts.trackedKwh} kWh. One meter may have stopped, so check the data notes before you trust a low number.`,
          }
        : base;
    return { output, inputTokens: 0, outputTokens: 0 };
  },
};
