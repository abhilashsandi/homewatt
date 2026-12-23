import { z } from "zod";

const time = z.iso.datetime({ offset: true });
const entity = z.string().regex(/^[a-z0-9_]+[.:][a-z0-9_]+$/);
const limit = z.int().min(1).max(1000);

const statisticsArgs = z.strictObject({
  source: z.literal("statistics"),
  entity_ids: z.array(entity).min(1).max(25),
  start_time: time,
  end_time: time,
  period: z.enum(["hour", "day", "week", "month"]),
  statistic_types: z.array(z.literal("change")).length(1),
  limit,
});

const historyArgs = z.strictObject({
  source: z.literal("history"),
  entity_ids: z.array(entity).length(1),
  start_time: time,
  end_time: time,
  limit,
  summary: z.boolean().optional(),
  offset: z.int().min(0).optional(),
  order: z.literal("asc").optional(),
  minimal_response: z.boolean().optional(),
  significant_changes_only: z.boolean().optional(),
});

const stateArgs = z.strictObject({
  entity_id: z.array(entity).min(1).max(100),
  fields: z.array(z.enum(["entity_id", "state", "attributes"])).optional(),
  attribute_keys: z.array(z.string()).optional(),
});

const searchArgs = z.strictObject({
  query: z.string().min(1).optional(),
  domain_filter: z.string().optional(),
  limit: z.int().min(1).max(1000).optional(),
  offset: z.int().min(0).optional(),
  result_fields: z.array(z.enum(["entity_id", "friendly_name", "state"])).optional(),
});

/** The complete list of tools HomeWatt can call. All are read-only. Deliberately not configurable. */
export const TOOL_ARGS: ReadonlyMap<string, z.ZodType<Record<string, unknown>>> = new Map<string, z.ZodType<Record<string, unknown>>>([
  ["ha_get_history", z.discriminatedUnion("source", [statisticsArgs, historyArgs])],
  ["ha_get_state", stateArgs],
  ["ha_search", searchArgs],
]);

export type StatisticsArgs = z.input<typeof statisticsArgs>;
export type HistoryArgs = z.input<typeof historyArgs>;
export type StateArgs = z.input<typeof stateArgs>;
export type SearchArgs = z.input<typeof searchArgs>;

export const toolResult = z.object({
  content: z.array(z.looseObject({ type: z.string(), text: z.string().optional() })),
  isError: z.boolean().optional(),
});

export const envelope = z.object({
  data: z.looseObject({ success: z.boolean().optional() }),
  metadata: z.looseObject({ home_assistant_timezone: z.string().optional() }).optional(),
  warnings: z.array(z.string()).optional(),
});

const nullableNumber = z.number().nullish().transform((v) => v ?? null);

export const statisticsData = z.object({
  entities: z.array(
    z.object({
      entity_id: z.string(),
      statistics: z.array(z.object({ start: z.number(), end: z.number(), change: nullableNumber })),
      unit_of_measurement: z.string().nullish(),
      has_more: z.boolean().optional(),
    }),
  ),
});

export const summaryData = z.object({
  entities: z.array(
    z.object({
      entity_id: z.string(),
      summary: z.object({ states: z.record(z.string(), z.object({ duration_s: z.number().min(0) })) }),
    }),
  ),
});

export const rowsData = z.object({
  entities: z.array(
    z.object({
      entity_id: z.string(),
      states: z.array(
        z.object({
          state: z.string(),
          attributes: z.record(z.string(), z.unknown()).nullish(),
          last_updated: z.iso.datetime({ offset: true }),
        }),
      ),
      has_more: z.boolean().optional(),
      next_offset: z.number().nullish(),
    }),
  ),
});

export const searchData = z.object({
  entities: z.array(z.object({ entity_id: z.string(), friendly_name: z.string().nullish() })).default([]),
  entity_has_more: z.boolean().optional(),
  entity_next_offset: z.number().nullish(),
});

export const statesData = z.object({
  states: z.record(z.string(), z.object({ state: z.string().optional(), attributes: z.record(z.string(), z.unknown()).default({}) })),
});
