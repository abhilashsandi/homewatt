import type { EnergyDevice } from "@/lib/config/schema";
import { HaError, type Gateway } from "@/lib/mcp/gateway";
import type { Span } from "@/lib/time/weeks";

const HOUR_MS = 3_600_000;
const MAX_IDS_PER_CALL = 25;
const MAX_ROWS = 1000;

type StatRow = { start: number; end: number; change: number | null };
export type SourceSeries = { unit: string | null; rows: StatRow[] };
export type HourRow = { startMs: number; kwh: number };
export type EnergyHistory = { rows: HourRow[]; problem?: string };
export type EnergyMeasure = { kwh: number | null; coverage: number; flat: boolean; longestFlatHours: number };

const KWH_PER_UNIT: Record<string, number> = { Wh: 0.001, kWh: 1, MWh: 1000 };

export function toKwh(value: number, unit: string | null | undefined): number | null {
  const factor = KWH_PER_UNIT[unit ?? ""];
  return factor === undefined ? null : value * factor;
}

/** Joins the current and older statistic IDs. Each one owns the hours up to its `until`, so nothing is counted twice. */
export function mergeRows(device: EnergyDevice, series: ReadonlyMap<string, SourceSeries>, sinceMs: number): HourRow[] {
  const older = device.previous.map((p) => ({ id: p.entityId, untilMs: Date.parse(p.until) })).sort((a, b) => a.untilMs - b.untilMs);
  const sources = [...older, { id: device.entityId, untilMs: Infinity }];
  let fromMs = -Infinity;
  const merged: HourRow[] = [];
  for (const { id, untilMs } of sources) {
    const source = series.get(id);
    const ordered = [...(source?.rows ?? [])].sort((a, b) => a.start - b.start);
    const first = ordered[0];
    // The first row a sensor ever records has no earlier value to compare with, so its zero means "no history".
    if (first?.change === 0 && first.start > sinceMs) ordered.shift();
    for (const r of ordered) {
      if (r.start < fromMs || r.start >= untilMs || r.change === null || r.change < 0) continue;
      const kwh = toKwh(r.change, source?.unit);
      if (kwh !== null) merged.push({ startMs: r.start, kwh });
    }
    fromMs = untilMs;
  }
  return merged;
}

export function measureEnergy(rows: HourRow[], span: Span): EnergyMeasure {
  const inside = rows.filter((r) => r.startMs >= span.startMs && r.startMs < span.endMs);
  const hours = (span.endMs - span.startMs) / HOUR_MS;
  const total = inside.reduce((sum, r) => sum + r.kwh, 0);
  const flat = inside.length > 0 && total === 0;
  let longest = 0;
  let quietSince: number | null = null;
  for (const r of inside) {
    if (r.kwh > 0) quietSince = null;
    else {
      quietSince ??= r.startMs;
      longest = Math.max(longest, (r.startMs - quietSince) / HOUR_MS + 1);
    }
  }
  return { kwh: inside.length === 0 || flat ? null : total, coverage: Math.min(1, inside.length / hours), flat, longestFlatHours: longest };
}

/** Reads hourly energy for every device over the given weeks, one week per call to stay within the row limit. */
export async function readEnergy(gateway: Gateway, devices: EnergyDevice[], weeks: Span[]): Promise<Map<string, EnergyHistory>> {
  const ids = devices.flatMap((d) => [d.entityId, ...d.previous.map((p) => p.entityId)]);
  const spans = [...weeks].sort((a, b) => a.startMs - b.startMs);
  const series = new Map<string, SourceSeries>();
  const problems = new Map<string, string>();

  for (const span of spans) {
    for (let i = 0; i < ids.length; i += MAX_IDS_PER_CALL) {
      const batch = ids.slice(i, i + MAX_IDS_PER_CALL);
      try {
        const { entities } = await gateway.statistics({
          source: "statistics",
          entity_ids: batch,
          start_time: new Date(span.startMs).toISOString(),
          end_time: new Date(span.endMs).toISOString(),
          period: "hour",
          statistic_types: ["change"],
          limit: MAX_ROWS,
        });
        for (const entity of entities) {
          if (!entity.statistics.length) continue;
          const unit = entity.unit_of_measurement ?? null;
          if (toKwh(0, unit) === null) problems.set(entity.entity_id, `Its energy unit (${unit ?? "none"}) is not one HomeWatt can convert, so it is left out.`);
          if (entity.has_more) problems.set(entity.entity_id, "Home Assistant's answer was cut short, so totals may be too low.");
          const known = series.get(entity.entity_id);
          series.set(entity.entity_id, { unit, rows: [...(known?.rows ?? []), ...entity.statistics] });
        }
      } catch (error) {
        if (!(error instanceof HaError) || error.kind === "connection") throw error;
        for (const id of batch) problems.set(id, `Its history could not be read: ${error.message}`);
      }
    }
  }

  const since = spans[0]?.startMs ?? 0;
  return new Map(
    devices.map((d) => {
      const problem = [d.entityId, ...d.previous.map((p) => p.entityId)].map((id) => problems.get(id)).find(Boolean);
      return [d.id, { rows: mergeRows(d, series, since), ...(problem && { problem }) }];
    }),
  );
}
