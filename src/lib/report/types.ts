// Shared by the server and the browser. Types only.
export type Unit = "kwh" | "hours";

export type DeviceReport = {
  id: string;
  label: string;
  unit: Unit;
  /** kWh or hours, following `unit`. Null when there is no trustworthy total. */
  value: number | null;
  /** kWh worked out from hours × watts. */
  estimated: boolean;
  hours: number | null;
  cost: number | null;
  /** Share of the week with known data, 0 to 1. */
  coverage: number;
  complete: boolean;
  /** Median of the usable earlier weeks, once there are enough of them. */
  usual: number | null;
  baselineWeeks: number;
  spike: boolean;
  /** value ÷ usual. Null when there is no baseline or usual is zero. */
  ratio: number | null;
};

export type NoteKind = "gap" | "flat" | "quiet" | "coverage" | "no-data" | "problem" | "baseline" | "merged" | "timezone";
export type Note = { kind: NoteKind; deviceId: string | null; label: string | null; text: string };

export type Analysis = {
  devices: DeviceReport[];
  top: DeviceReport[];
  others: { count: number; kwh: number };
  runtime: DeviceReport[];
  spikes: DeviceReport[];
  notes: Note[];
  coverage: { configured: number; reporting: number; complete: number };
  trackedKwh: number;
  trackedCost: number | null;
};

export type SoFarRow = Pick<DeviceReport, "id" | "label" | "unit" | "value" | "estimated">;
export type WeekRange = { start: string; end: string };

export type FallbackReason = "no-key" | "limit" | "invalid" | "cut-short" | "unavailable";

export type NarrativeView = {
  headline: string;
  summary: string;
  highlights: { factId: string; text: string }[];
  suggestions: { title: string; why: string; yaml: string }[];
  source: "model" | "template";
  reason: FallbackReason | null;
  model: string | null;
  tokens: { input: number; output: number };
  cached: boolean;
  callsToday: number;
  maxCallsPerDay: number;
};

export type ReportView = Analysis & {
  dryRun: boolean;
  generatedAt: string;
  timezone: string;
  currency: string;
  week: WeekRange & { hours: number };
  weeks: WeekRange[];
  soFar: { start: string; rows: SoFarRow[] };
  narrative: NarrativeView;
};

export type ApiError = { error: { code: "config" | "connection" | "bad-week" | "forbidden" | "internal"; message: string } };
