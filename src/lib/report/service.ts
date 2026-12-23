import { analyze, soFar, type DeviceInput, type Measure } from "@/lib/analysis/analyze";
import type { Redactor } from "@/lib/config/redact";
import { ConfigError, type EnergyDevice, type HomeConfig, type RuntimeDevice } from "@/lib/config/schema";
import { measureEnergy, readEnergy } from "@/lib/history/energy";
import { readRuntime } from "@/lib/history/runtime";
import { buildFacts } from "@/lib/llm/facts";
import type { TextModel } from "@/lib/llm/model";
import { narrate } from "@/lib/llm/narrate";
import { fillYaml } from "@/lib/llm/yaml";
import { createGateway, HaError, type Connector, type Gateway } from "@/lib/mcp/gateway";
import { snapshotKey, type Snapshot, type Store } from "@/lib/store/store";
import { currentWeek, lastCompleteWeek, localDate, pickableWeeks, previousWeeks, resolveWeek, type Span } from "@/lib/time/weeks";
import type { ReportView } from "./types";

const DAY_MS = 86_400_000;
const NOTHING: Measure = { value: null, coverage: 0, flat: false, longestFlatHours: 0 };

export class BadWeekError extends Error {
  constructor() {
    super("That week is not available. Pick one of the listed weeks.");
  }
}

export type ServiceDeps = {
  config: HomeConfig;
  connect: Connector;
  redact: Redactor;
  store: Store;
  model: TextModel | null;
  now: () => number;
  dryRun: boolean;
};

const runtimeMeasure = (s: Snapshot | null): Measure | null => s && { ...NOTHING, value: s.hours, coverage: s.coverage };

function validTimezone(name: string | undefined) {
  try {
    return name && new Intl.DateTimeFormat("en", { timeZone: name }) ? name : null;
  } catch {
    return null;
  }
}

/** Any history call carries the timezone, so ask for one day of the first device. */
async function haTimezone(gateway: Gateway, config: HomeConfig, now: number) {
  const { timezone } = await gateway.statistics({
    source: "statistics",
    entity_ids: config.devices.slice(0, 1).map((d) => d.entityId),
    start_time: new Date(now - DAY_MS).toISOString(),
    end_time: new Date(now).toISOString(),
    period: "day",
    statistic_types: ["change"],
    limit: 2,
  });
  return validTimezone(timezone);
}

export function createService({ config, connect, redact, store, model, now: clock, dryRun }: ServiceDeps) {
  const energyDevices = config.devices.filter((d): d is EnergyDevice => d.source === "energy");
  const runtimeDevices = config.devices.filter((d): d is RuntimeDevice => d.source === "runtime");

  async function withGateway<T>(work: (gateway: Gateway) => Promise<T>): Promise<T> {
    const gateway = createGateway({ connect, redact });
    try {
      return await work(gateway);
    } finally {
      await gateway.close();
    }
  }

  async function timezones(gateway: Gateway, now: number) {
    const reported = await haTimezone(gateway, config, now);
    const timezone = config.timezone ?? reported;
    if (!timezone) throw new ConfigError('Home Assistant did not report a timezone. Set "timezone" in the home config.');
    return { timezone, reported };
  }

  /** A finished week's runtime: the saved snapshot if it is complete, else a fresh reading, which is then saved. */
  async function finishedWeek(gateway: Gateway, device: RuntimeDevice, week: Span, timezone: string): Promise<Snapshot | null> {
    const key = snapshotKey(device, week);
    const saved = store.getSnapshot(key);
    if (saved && saved.coverage >= 1) return saved;
    const fresh = await readRuntime(gateway, device, week, timezone);
    if (fresh.coverage > 0) store.saveSnapshot(key, fresh);
    return store.getSnapshot(key);
  }

  return {
    /** Saves last week's runtime without building a report. */
    async snapshot() {
      return withGateway(async (gateway) => {
        const now = clock();
        const { timezone } = await timezones(gateway, now);
        const week = lastCompleteWeek(now, timezone, config.weekStartsOn);
        const saved = [];
        for (const device of runtimeDevices) saved.push({ label: device.label, snapshot: await finishedWeek(gateway, device, week, timezone) });
        return { week, saved };
      });
    },

    async report({ week: requested, force = false }: { week?: string; force?: boolean }): Promise<ReportView> {
      const now = clock();
      const gathered = await withGateway(async (gateway) => {
        const { timezone, reported } = await timezones(gateway, now);
        const week = resolveWeek(requested, now, timezone, config.weekStartsOn);
        if (!week) throw new BadWeekError();
        const earlier = previousWeeks(week, config.spike.baselineWeeks, timezone);
        const current = { startMs: currentWeek(now, timezone, config.weekStartsOn).startMs, endMs: now };
        const hasCurrent = current.endMs > current.startMs;

        const inputs = new Map<string, DeviceInput>();
        const currentMeasures = new Map<string, Measure>();

        const energy = energyDevices.length ? await readEnergy(gateway, energyDevices, [week, ...earlier, ...(hasCurrent ? [current] : [])]) : new Map<string, never>();
        for (const device of energyDevices) {
          const history = energy.get(device.id) ?? { rows: [] };
          const measure = (span: Span): Measure => {
            const { kwh, ...rest } = measureEnergy(history.rows, span);
            return { value: kwh, ...rest };
          };
          inputs.set(device.id, { report: measure(week), baseline: earlier.map(measure), ...("problem" in history && history.problem && { problem: history.problem }) });
          if (hasCurrent) currentMeasures.set(device.id, measure(current));
        }

        for (const device of runtimeDevices) {
          const baseline = earlier.map((w) => runtimeMeasure(store.getSnapshot(snapshotKey(device, w))));
          try {
            inputs.set(device.id, { report: runtimeMeasure(await finishedWeek(gateway, device, week, timezone)) ?? NOTHING, baseline });
            if (hasCurrent) currentMeasures.set(device.id, runtimeMeasure(await readRuntime(gateway, device, current, timezone)) ?? NOTHING);
          } catch (error) {
            if (!(error instanceof HaError) || error.kind === "connection") throw error;
            const report = inputs.get(device.id)?.report ?? runtimeMeasure(store.getSnapshot(snapshotKey(device, week))) ?? NOTHING;
            inputs.set(device.id, { report, baseline, problem: `Its history could not be read: ${error.message}` });
          }
        }
        return { timezone, reported, week, earlier, current, inputs, currentMeasures };
      });

      const { timezone, reported, week, earlier, inputs, currentMeasures } = gathered;
      const analysis = analyze({ config, timezone, week, baselineWeeks: earlier, inputs });
      if (reported && reported !== timezone) {
        analysis.notes.unshift({ kind: "timezone", deviceId: null, label: null, text: `The config uses ${timezone}, but Home Assistant reports ${reported}. Weeks follow the config.` });
      }

      const facts = buildFacts(analysis, { start: week.start, end: week.end }, config.currency);
      const narrative = await narrate({ facts, model, store, limits: config.llm, day: localDate(now, timezone), force });
      const entities = new Map(config.devices.map((d) => [d.id, d.entityId]));

      return {
        ...analysis,
        dryRun,
        generatedAt: new Date(now).toISOString(),
        timezone,
        currency: config.currency,
        week: { start: week.start, end: week.end, hours: (week.endMs - week.startMs) / 3_600_000 },
        weeks: pickableWeeks(now, timezone, config.weekStartsOn).map(({ start, end }) => ({ start, end })),
        soFar: { start: localDate(gathered.current.startMs, timezone), rows: soFar(config, currentMeasures) },
        narrative: { ...narrative, suggestions: narrative.suggestions.map(({ title, why, yaml }) => ({ title, why, yaml: fillYaml(yaml, entities) })) },
      };
    },
  };
}

export type Service = ReturnType<typeof createService>;
