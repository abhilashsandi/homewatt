import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOCAL_CONFIG } from "@/lib/config/load";
import { meterStem } from "@/lib/config/schema";
import { toKwh } from "@/lib/history/energy";
import type { Gateway } from "@/lib/mcp/gateway";

const PAGE = 500;
const STATES_PER_CALL = 100;

const chunks = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Of several periods of one meter, prefer the lifetime total, then the longest period. */
function rank(id: string) {
  if (meterStem(id) === id) return 0;
  return /year/.test(id) ? 1 : /month/.test(id) ? 2 : /week/.test(id) ? 3 : 4;
}

/** A starter config with every cumulative energy sensor, each meter once. */
export async function discover(gateway: Gateway) {
  const names = new Map<string, string | null | undefined>();
  for (let offset = 0; ; ) {
    const page = await gateway.search({ domain_filter: "sensor", limit: PAGE, offset, result_fields: ["entity_id", "friendly_name"] });
    for (const e of page.entities) names.set(e.entity_id, e.friendly_name);
    if (!page.entity_has_more || !page.entities.length) break;
    offset = page.entity_next_offset ?? offset + page.entities.length;
  }

  const meters: string[] = [];
  for (const batch of chunks([...names.keys()], STATES_PER_CALL)) {
    const { states } = await gateway.states({ entity_id: batch, fields: ["state", "attributes"], attribute_keys: ["device_class", "state_class", "unit_of_measurement"] });
    for (const [id, { attributes: a }] of Object.entries(states)) {
      if (a.device_class === "energy" && ["total", "total_increasing"].includes(String(a.state_class)) && toKwh(0, String(a.unit_of_measurement)) !== null) meters.push(id);
    }
  }

  const best = new Map<string, string>();
  for (const id of meters.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))) if (!best.has(meterStem(id))) best.set(meterStem(id), id);

  return {
    $schema: "./homewatt.config.schema.json",
    devices: [...best.values()].sort().map((entityId) => {
      const name = entityId.split(".")[1] ?? entityId;
      return { id: name.replace(/^(?![a-z])/, "d_"), label: (names.get(entityId)?.trim() || name).slice(0, 60), source: "energy" as const, entityId };
    }),
  };
}

/** The target is fixed, and git must be ignoring it. */
export function writeLocalConfig(cwd: string, text: string) {
  const path = join(cwd, LOCAL_CONFIG);
  // check-ignore also fails for a file that is already tracked.
  if (spawnSync("git", ["check-ignore", "-q", LOCAL_CONFIG], { cwd }).status !== 0) throw new Error(`${LOCAL_CONFIG} is not ignored by git here, so nothing was written.`);
  if (existsSync(path)) throw new Error(`${LOCAL_CONFIG} already exists, so nothing was written. Move it away first, or copy from the printed output.`);
  writeFileSync(path, text, { flag: "wx" });
  return path;
}
