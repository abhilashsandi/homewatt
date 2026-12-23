import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { RuntimeDevice } from "@/lib/config/schema";
import type { Span } from "@/lib/time/weeks";

const MAX_CACHED_REPORTS = 100;

const snapshot = z.object({ hours: z.number().nullable(), coverage: z.number() });
const contents = z.object({
  snapshots: z.record(z.string(), snapshot).default({}),
  reports: z.record(z.string(), z.unknown()).default({}),
  calls: z.object({ day: z.string(), count: z.int() }).default({ day: "", count: 0 }),
});

type Contents = z.output<typeof contents>;
export type Snapshot = z.output<typeof snapshot>;

export interface Store {
  getSnapshot(key: string): Snapshot | null;
  /** Keeps whichever snapshot covers more of the week, since Home Assistant purges old states. */
  saveSnapshot(key: string, value: Snapshot): void;
  getReport(key: string): unknown;
  saveReport(key: string, value: unknown): void;
  callsOn(day: string): number;
  /** Counts one model call, or returns false when the day's limit is used up. */
  takeCall(day: string, max: number): boolean;
}

/** Tied to what was measured, so changing the entity or its active states starts a new baseline. */
export const snapshotKey = (device: RuntimeDevice, week: Span) =>
  JSON.stringify([device.entityId, device.attribute ?? null, [...device.activeStates].sort(), week.startMs, week.endMs]);

function createStore(load: () => Contents, save: (data: Contents) => void): Store {
  const update = (change: (data: Contents) => void) => {
    const data = load();
    change(data);
    save(data);
  };
  const callsOn = (day: string) => {
    const { calls } = load();
    return calls.day === day ? calls.count : 0;
  };
  return {
    getSnapshot: (key) => load().snapshots[key] ?? null,
    saveSnapshot(key, value) {
      const known = load().snapshots[key];
      if (!known || value.coverage > known.coverage) update((d) => void (d.snapshots[key] = value));
    },
    getReport: (key) => load().reports[key],
    saveReport(key, value) {
      update((d) => {
        delete d.reports[key];
        d.reports[key] = value;
        for (const old of Object.keys(d.reports).slice(0, -MAX_CACHED_REPORTS)) delete d.reports[old];
      });
    },
    callsOn,
    takeCall(day, max) {
      const count = callsOn(day);
      if (count >= max) return false;
      update((d) => void (d.calls = { day, count: count + 1 }));
      return true;
    },
  };
}

export function memoryStore(): Store {
  const data = contents.parse({});
  return createStore(() => data, () => {});
}

/** One JSON file, replaced atomically. Reads and writes are synchronous, so requests cannot interleave. */
export function fileStore(dir: string): Store {
  const path = join(/* turbopackIgnore: true */ dir, "homewatt.json");
  return createStore(
    () => {
      if (!existsSync(path)) return contents.parse({});
      try {
        return contents.parse(JSON.parse(readFileSync(path, "utf8")));
      } catch {
        renameSync(path, `${path}.damaged-${Date.now()}`);
        return contents.parse({});
      }
    },
    (data) => {
      mkdirSync(dir, { recursive: true });
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify(data));
      renameSync(temporary, path);
    },
  );
}
