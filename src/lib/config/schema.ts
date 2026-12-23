import { z } from "zod";

export class ConfigError extends Error {
  override name = "ConfigError";
}

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
const entityId = z.string().regex(/^[a-z0-9_]+\.[a-z0-9_]+$/, "must look like sensor.demo_energy");
const statisticId = z.string().regex(/^[a-z0-9_]+[.:][a-z0-9_]+$/, "must look like sensor.demo_energy");
const date = z.iso.date();
const positive = z.number().positive();

function isTimezone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const gap = z
  .strictObject({ from: date, to: date, note: z.string().max(200).default("") })
  .refine((g) => g.from <= g.to, { path: ["to"], error: "must not be before \"from\"" });

const common = {
  id: z.string().regex(/^[a-z][a-z0-9_]*$/, "must be lower case letters, digits and underscores"),
  label: z.string().trim().min(1).max(60),
  gaps: z.array(gap).default([]),
};

const energyDevice = z.strictObject({
  ...common,
  source: z.literal("energy"),
  entityId: statisticId.describe("A cumulative kWh or Wh sensor"),
  previous: z
    .array(z.strictObject({ entityId: statisticId, until: z.iso.datetime({ offset: true }) }))
    .default([])
    .describe("Older statistic IDs of the same device"),
});

const runtimeDevice = z.strictObject({
  ...common,
  source: z.literal("runtime"),
  entityId,
  attribute: z.string().min(1).optional().describe("Read this attribute instead of the state"),
  activeStates: z.array(z.string().min(1)).min(1),
  watts: positive.nullable().default(null).describe("null reports hours only"),
});

export const homeConfigSchema = z.strictObject({
  $schema: z.string().optional(),
  timezone: z.string().refine(isTimezone, "must be an IANA timezone name").nullable().default(null).describe("null uses the timezone Home Assistant reports"),
  weekStartsOn: z.enum(WEEKDAYS).default("monday"),
  currency: z.string().regex(/^[A-Z]{3}$/, "must be a three-letter code such as USD").default("USD"),
  pricePerKwh: positive.nullable().default(null).describe("null hides all costs"),
  topN: z.int().min(1).max(50).default(5),
  spike: z
    .strictObject({
      baselineWeeks: z.int().min(1).max(12).default(4),
      minBaselineWeeks: z.int().min(1).max(12).default(3),
      ratio: z.number().min(1).default(1.5),
      minDeltaKwh: z.number().min(0).default(2),
      minDeltaHours: z.number().min(0).default(3),
    })
    .prefault({}),
  llm: z
    .strictObject({
      maxOutputTokens: z.int().min(200).max(20000).default(1500),
      maxCallsPerDay: z.int().min(0).max(1000).default(10),
      timeoutMs: z.int().min(1000).max(300000).default(60000),
    })
    .prefault({}),
  devices: z.array(z.discriminatedUnion("source", [energyDevice, runtimeDevice])).min(1),
});

export type HomeConfig = z.output<typeof homeConfigSchema>;
export type Device = HomeConfig["devices"][number];
export type EnergyDevice = Extract<Device, { source: "energy" }>;
export type RuntimeDevice = Extract<Device, { source: "runtime" }>;

const PERIOD_TOKENS = /_(today|yesterday|daily|weekly|monthly|yearly|this_(day|week|month|year)|(day|week|month|year)_to_date)(?=_|$)/g;
/** "x_energy_today" and "x_energy_this_month" are the same energy. */
export const meterStem = (id: string) => id.replace(PERIOD_TOKENS, "");

function crossChecks(config: HomeConfig): string[] {
  const problems: string[] = [];
  if (config.spike.minBaselineWeeks > config.spike.baselineWeeks) problems.push("spike.minBaselineWeeks: must not be more than spike.baselineWeeks");
  const ids = new Set<string>();
  const owners = new Map<string, number>();
  const stems = new Map<string, number>();
  config.devices.forEach((device, i) => {
    if (ids.has(device.id)) problems.push(`devices[${i}].id: "${device.id}" is already used by another device`);
    ids.add(device.id);
    if (device.source === "runtime") {
      const key = `${device.entityId}#${device.attribute ?? ""}`;
      if (owners.has(key)) problems.push(`devices[${i}].entityId: already used by devices[${owners.get(key)}], so it would be counted twice`);
      owners.set(key, i);
      return;
    }
    const sources = [{ path: "entityId", id: device.entityId }, ...device.previous.map((p, j) => ({ path: `previous[${j}].entityId`, id: p.entityId }))];
    for (const { path, id } of sources) {
      const stem = meterStem(id);
      const sameStem = stems.get(stem);
      if (owners.has(id)) problems.push(`devices[${i}].${path}: already used by devices[${owners.get(id)}], so it would be counted twice`);
      else if (sameStem !== undefined && sameStem !== i) problems.push(`devices[${i}].${path}: looks like the same meter as devices[${sameStem}] over another period, so keep only one`);
      owners.set(id, i);
      stems.set(stem, i);
    }
  });
  return problems;
}

const formatPath = (path: PropertyKey[]) => path.reduce<string>((out, key) => (typeof key === "number" ? `${out}[${key}]` : out ? `${out}.${String(key)}` : String(key)), "");

export function parseHomeConfig(input: unknown): HomeConfig {
  const parsed = homeConfigSchema.safeParse(input);
  const problems = parsed.success ? crossChecks(parsed.data) : parsed.error.issues.map((i) => `${formatPath(i.path) || "config"}: ${i.message}`);
  if (!parsed.success || problems.length) throw new ConfigError(`The home config has a problem.\n${problems.map((p) => `- ${p}`).join("\n")}`);
  return parsed.data;
}
