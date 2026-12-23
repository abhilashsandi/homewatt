import type { RuntimeDevice } from "@/lib/config/schema";
import { HaError, type Gateway } from "@/lib/mcp/gateway";
import { splitLocalDays, type Span } from "@/lib/time/weeks";

const HOUR_MS = 3_600_000;
const MAX_ROWS = 1000;
const MAX_PAGES_PER_DAY = 100;
const UNKNOWN = new Set(["unavailable", "unknown", ""]);

type StateRow = { state: string; last_updated: string; attributes?: Record<string, unknown> | null };
export type RuntimeMeasure = { hours: number | null; coverage: number };

const measure = (activeMs: number, knownMs: number, span: Span): RuntimeMeasure => ({
  hours: knownMs > 0 ? activeMs / HOUR_MS : null,
  coverage: Math.min(1, knownMs / (span.endMs - span.startMs)),
});

export function summarizeRuntime(states: Record<string, { duration_s: number }>, device: RuntimeDevice, span: Span): RuntimeMeasure {
  let activeMs = 0;
  let knownMs = 0;
  for (const [state, { duration_s }] of Object.entries(states)) {
    if (UNKNOWN.has(state)) continue;
    knownMs += duration_s * 1000;
    if (device.activeStates.includes(state)) activeMs += duration_s * 1000;
  }
  return measure(activeMs, knownMs, span);
}

/** The attribute's value, or null when it is not known. An entity that is off often drops the attribute. */
function valueOf(row: StateRow, attribute: string): string | null {
  if (UNKNOWN.has(row.state)) return null;
  const value = row.attributes?.[attribute];
  if (typeof value === "string" && !UNKNOWN.has(value)) return value;
  return row.state === "off" ? "off" : null;
}

export function integrateRows(rows: StateRow[], device: RuntimeDevice, span: Span) {
  let activeMs = 0;
  let knownMs = 0;
  rows.forEach((row, i) => {
    const next = rows[i + 1];
    const from = Math.max(Date.parse(row.last_updated), span.startMs);
    const to = Math.min(next ? Date.parse(next.last_updated) : span.endMs, span.endMs);
    const value = valueOf(row, device.attribute ?? "");
    if (to <= from || value === null) return;
    knownMs += to - from;
    if (device.activeStates.includes(value)) activeMs += to - from;
  });
  return { activeMs, knownMs };
}

async function readDay(gateway: Gateway, device: RuntimeDevice, day: Span): Promise<StateRow[]> {
  const rows: StateRow[] = [];
  let offset = 0;
  for (let page = 0; page < MAX_PAGES_PER_DAY; page++) {
    const { entities } = await gateway.stateRows({
      source: "history",
      entity_ids: [device.entityId],
      start_time: new Date(day.startMs).toISOString(),
      end_time: new Date(day.endMs).toISOString(),
      order: "asc",
      minimal_response: false,
      significant_changes_only: false,
      limit: MAX_ROWS,
      offset,
    });
    const entity = entities.find((e) => e.entity_id === device.entityId);
    rows.push(...(entity?.states ?? []));
    if (!entity?.has_more || !entity.states.length) return rows;
    offset = entity.next_offset ?? offset + entity.states.length;
  }
  throw new HaError("response", "One day holds more state changes than HomeWatt can read.");
}

export async function readRuntime(gateway: Gateway, device: RuntimeDevice, span: Span, tz: string): Promise<RuntimeMeasure> {
  if (device.attribute === undefined) {
    const { entities } = await gateway.stateSummary({
      source: "history",
      entity_ids: [device.entityId],
      start_time: new Date(span.startMs).toISOString(),
      end_time: new Date(span.endMs).toISOString(),
      limit: MAX_ROWS,
    });
    return summarizeRuntime(entities.find((e) => e.entity_id === device.entityId)?.summary.states ?? {}, device, span);
  }
  let activeMs = 0;
  let knownMs = 0;
  for (const day of splitLocalDays(span.startMs, span.endMs, tz)) {
    const part = integrateRows(await readDay(gateway, device, day), device, day);
    activeMs += part.activeMs;
    knownMs += part.knownMs;
  }
  return measure(activeMs, knownMs, span);
}
