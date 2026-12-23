import type { Device, HomeConfig } from "@/lib/config/schema";
import type { Analysis, DeviceReport, Note, NoteKind, SoFarRow } from "@/lib/report/types";
import { dateStartMs, nextDateStartMs, type Span, type Week } from "@/lib/time/weeks";

/** Below this share of known time, a week is incomplete. */
export const MIN_COVERAGE = 0.9;
const QUIET_HOURS = 48;
const QUIET_FACTOR = 2;

/** One device in one week. `value` is kWh for energy devices and hours for runtime devices. */
export type Measure = { value: number | null; coverage: number; flat: boolean; longestFlatHours: number };
/** `baseline` holds the previous weeks, newest first. Null means nothing is known about that week. */
export type DeviceInput = { report: Measure; baseline: (Measure | null)[]; problem?: string };

export function median(values: number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  const upper = sorted[middle];
  if (upper === undefined) return null;
  return sorted.length % 2 ? upper : ((sorted[middle - 1] ?? upper) + upper) / 2;
}

const touchedGap = (device: Device, span: Span, tz: string) =>
  device.gaps.find((g) => dateStartMs(g.from, tz) < span.endMs && nextDateStartMs(g.to, tz) > span.startMs);

const isUsable = (m: Measure | null): m is Measure & { value: number } => m !== null && m.value !== null && !m.flat && m.coverage >= MIN_COVERAGE;

const wattsOf = (device: Device) => (device.source === "runtime" ? device.watts : null);
const unitOf = (device: Device) => (device.source === "energy" || device.watts !== null ? "kwh" : "hours");

/** Hours become kWh when the device has watts. */
function convert(device: Device, value: number | null): number | null {
  const watts = wattsOf(device);
  return value === null || watts === null ? value : (value * watts) / 1000;
}

type AnalyzeArgs = { config: HomeConfig; timezone: string; week: Week; baselineWeeks: Week[]; inputs: ReadonlyMap<string, DeviceInput> };

export function analyze({ config, timezone, week, baselineWeeks, inputs }: AnalyzeArgs): Analysis {
  const notes: Note[] = [];
  const { spike: rule } = config;

  const devices = config.devices.map((device): DeviceReport => {
    const input = inputs.get(device.id) ?? { report: { value: null, coverage: 0, flat: false, longestFlatHours: 0 }, baseline: [] };
    const { report } = input;
    const note = (kind: NoteKind, text: string) => notes.push({ kind, deviceId: device.id, label: device.label, text });

    const gap = touchedGap(device, week, timezone);
    const usable = input.baseline.filter((m, i): m is Measure & { value: number } => {
      const span = baselineWeeks[i];
      return span !== undefined && isUsable(m) && !touchedGap(device, span, timezone);
    });
    const complete = isUsable(report) && !gap;
    const unit = unitOf(device);
    const value = convert(device, report.value);
    const usual = usable.length >= rule.minBaselineWeeks ? convert(device, median(usable.map((m) => m.value))) : null;
    const delta = value !== null && usual !== null ? value - usual : 0;
    const spike = complete && value !== null && usual !== null && value >= usual * rule.ratio && delta > 0 && delta >= (unit === "kwh" ? rule.minDeltaKwh : rule.minDeltaHours);

    const percent = `${Math.floor(report.coverage * 100)}%`;
    if (input.problem) note("problem", input.problem);
    if (report.flat) {
      note("flat", "The meter did not move all week. This is possible missing data, not proof of zero use. If the integration was down, that energy may never show up.");
    } else if (report.value === null) {
      if (!input.problem) note("no-data", "Home Assistant has no data for this week.");
    } else {
      if (gap) note("gap", `Known missing data from ${gap.from} to ${gap.to}${gap.note ? ` (${gap.note})` : ""}. The total is partial and was not tested for spikes.`);
      if (report.coverage < MIN_COVERAGE) note("coverage", `Data covers ${percent} of the week, so the total is partial and was not tested for spikes.`);
      const normalQuiet = median(usable.map((m) => m.longestFlatHours));
      if (usual !== null && normalQuiet !== null && report.longestFlatHours >= QUIET_HOURS && report.longestFlatHours > normalQuiet * QUIET_FACTOR) {
        note("quiet", `The meter stood still for ${Math.round(report.longestFlatHours)} hours in a row, which is unusual for it. Some use may be missing.`);
      }
    }
    if (usual === null && report.value !== null) {
      const saved = Math.max(1, usable.length + (complete ? 1 : 0));
      note(
        "baseline",
        device.source === "runtime"
          ? `Building baseline, week ${Math.min(saved, rule.baselineWeeks)} of ${rule.baselineWeeks}. Spikes are not tested yet.`
          : `Not enough history to test for spikes: ${usable.length} of the ${rule.minBaselineWeeks} usable earlier weeks needed.`,
      );
    }
    if (device.source === "energy") {
      const oldest = baselineWeeks.at(-1)?.startMs ?? week.startMs;
      if (device.previous.some((p) => Date.parse(p.until) > oldest && Date.parse(p.until) < week.endMs)) {
        note("merged", "This device's sensor was replaced. Older history comes from its previous statistic, counted once.");
      }
    }

    return {
      id: device.id,
      label: device.label,
      unit,
      value,
      estimated: wattsOf(device) !== null,
      hours: device.source === "runtime" ? report.value : null,
      cost: unit === "kwh" && value !== null && config.pricePerKwh !== null ? value * config.pricePerKwh : null,
      coverage: report.coverage,
      complete,
      usual,
      baselineWeeks: usable.length,
      spike,
      ratio: value !== null && usual !== null && usual > 0 ? value / usual : null,
    };
  });

  const byValue = (a: DeviceReport, b: DeviceReport) => (b.value ?? -1) - (a.value ?? -1);
  const ranked = devices.filter((d) => d.unit === "kwh" && d.value !== null).sort(byValue);
  const rest = ranked.slice(config.topN);
  const sum = (list: DeviceReport[]) => list.reduce((total, d) => total + (d.value ?? 0), 0);
  const trackedKwh = sum(ranked);

  return {
    devices,
    top: ranked.slice(0, config.topN),
    others: { count: rest.length, kwh: sum(rest) },
    runtime: devices.filter((d) => d.unit === "hours").sort(byValue),
    spikes: devices.filter((d) => d.spike).sort((a, b) => (b.ratio ?? Infinity) - (a.ratio ?? Infinity)),
    notes: notes.sort((a, b) => NOTE_ORDER.indexOf(a.kind) - NOTE_ORDER.indexOf(b.kind)),
    coverage: { configured: devices.length, reporting: devices.filter((d) => d.value !== null).length, complete: devices.filter((d) => d.complete).length },
    trackedKwh,
    trackedCost: config.pricePerKwh === null ? null : trackedKwh * config.pricePerKwh,
  };
}

const NOTE_ORDER: NoteKind[] = ["timezone", "problem", "no-data", "flat", "gap", "coverage", "quiet", "baseline", "merged"];

/** The current, unfinished week. Values only: it is never compared with the baseline. */
export function soFar(config: HomeConfig, measures: ReadonlyMap<string, Measure>): SoFarRow[] {
  return config.devices.map((device) => ({
    id: device.id,
    label: device.label,
    unit: unitOf(device),
    value: convert(device, measures.get(device.id)?.value ?? null),
    estimated: wattsOf(device) !== null,
  }));
}
