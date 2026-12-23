import type { Analysis, DeviceReport, NoteKind, WeekRange } from "@/lib/report/types";

const round = (value: number, decimals: number) => Number(value.toFixed(decimals));

function measured(d: DeviceReport) {
  const [value, usual] = [d.value ?? 0, d.usual];
  const amounts =
    d.unit === "kwh"
      ? { kwh: round(value, 1), ...(usual !== null && { usualKwh: round(usual, 1) }), ...(d.hours !== null && { runHours: round(d.hours, 1) }) }
      : { hours: round(value, 1), ...(usual !== null && { usualHours: round(usual, 1) }) };
  return {
    device: d.id,
    label: d.label,
    ...amounts,
    ...(d.ratio !== null && { ratio: round(d.ratio, 1), changePercent: Math.round((d.ratio - 1) * 100) }),
    ...(d.cost !== null && { cost: round(d.cost, 2) }),
    ...(d.estimated && { estimated: true }),
    ...(!d.complete && { partialData: true, coveragePercent: Math.floor(d.coverage * 100) }),
  };
}

function extra(d: DeviceReport) {
  const more = round((d.value ?? 0) - (d.usual ?? 0), 1);
  return d.unit === "kwh" ? { extraKwh: more } : { extraHours: more };
}

/** Everything the model may know. Labels, rounded numbers and device keys from the config, and nothing else. */
export function buildFacts(a: Analysis, week: WeekRange, currency: string) {
  return {
    week,
    devicesConfigured: a.coverage.configured,
    devicesReporting: a.coverage.reporting,
    devicesComplete: a.coverage.complete,
    devicesWithKwh: a.top.length + a.others.count,
    trackedKwh: round(a.trackedKwh, 1),
    ...(a.trackedCost !== null && { trackedCost: round(a.trackedCost, 2), currency }),
    topConsumers: a.top.map((d) => ({ factId: `top:${d.id}`, ...measured(d), ...(a.trackedKwh > 0 && { sharePercent: Math.round(((d.value ?? 0) / a.trackedKwh) * 100) }) })),
    spikes: a.spikes.map((d) => ({ factId: `spike:${d.id}`, ...measured(d), ...extra(d) })),
    runtime: a.runtime.filter((d) => d.value !== null).map((d) => ({ factId: `runtime:${d.id}`, ...measured(d) })),
    notes: a.notes.map((n): { factId: string; issue: NoteKind; device: string | null; label: string | null } => ({
      factId: `note:${n.kind}:${n.deviceId ?? "all"}`,
      issue: n.kind,
      device: n.deviceId,
      label: n.label,
    })),
  };
}

export type Facts = ReturnType<typeof buildFacts>;

const listed = (facts: Facts) => [...facts.topConsumers, ...facts.spikes, ...facts.runtime, ...facts.notes];
export const factIds = (facts: Facts) => new Set(listed(facts).map((f) => f.factId));
export const factLabels = (facts: Facts) => new Set(listed(facts).map((f) => f.label).filter((l) => l !== null));
export const factDevices = (facts: Facts) => new Set(listed(facts).map((f) => f.device).filter((d) => d !== null));
