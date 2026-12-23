import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RuntimeDevice } from "@/lib/config/schema";
import { fileStore, memoryStore, snapshotKey, type Store } from "@/lib/store/store";

const device: RuntimeDevice = { id: "fan", label: "Fan", source: "runtime", entityId: "fan.demo", activeStates: ["on"], watts: null, gaps: [] };
const week = { startMs: 1_000, endMs: 2_000 };
const newDir = () => mkdtempSync(join(tmpdir(), "hw-store-"));

const kinds: [string, () => Store][] = [
  ["file", () => fileStore(newDir())],
  ["memory", () => memoryStore()],
];

describe.each(kinds)("AC-20 snapshots in a %s store", (_name, make) => {
  it("keeps the better snapshot of a week", () => {
    const store = make();
    const key = snapshotKey(device, week);
    expect(store.getSnapshot(key)).toBeNull();
    store.saveSnapshot(key, { hours: 10, coverage: 0.95 });
    store.saveSnapshot(key, { hours: 2, coverage: 0.3 });
    expect(store.getSnapshot(key)).toEqual({ hours: 10, coverage: 0.95 });
    store.saveSnapshot(key, { hours: 11, coverage: 1 });
    expect(store.getSnapshot(key)?.hours).toBe(11);
  });
});

describe("AC-20 snapshot identity", () => {
  it("changes with what is measured, not with the label or watts", () => {
    const key = snapshotKey(device, week);
    expect(snapshotKey({ ...device, label: "Other", watts: 40 }, week)).toBe(key);
    expect(snapshotKey({ ...device, activeStates: ["on", "auto"] }, week)).not.toBe(key);
    expect(snapshotKey({ ...device, attribute: "mode" }, week)).not.toBe(key);
    expect(snapshotKey(device, { startMs: 1_000, endMs: 3_000 })).not.toBe(key);
  });
  it("survives a restart, and leaves no temporary files", () => {
    const dir = newDir();
    fileStore(dir).saveSnapshot("k", { hours: 1, coverage: 1 });
    expect(fileStore(dir).getSnapshot("k")).toEqual({ hours: 1, coverage: 1 });
    expect(readdirSync(dir)).toEqual(["homewatt.json"]);
  });
  it("sets a damaged file aside instead of overwriting it", () => {
    const dir = newDir();
    writeFileSync(join(dir, "homewatt.json"), "{ broken");
    const store = fileStore(dir);
    expect(store.getSnapshot("k")).toBeNull();
    store.saveSnapshot("k", { hours: 1, coverage: 1 });
    const kept = readdirSync(dir).find((f) => f.includes("damaged"));
    expect(readFileSync(join(dir, kept ?? ""), "utf8")).toBe("{ broken");
  });
});

describe.each(kinds)("AC-36 cache and daily limit in a %s store", (_name, make) => {
  it("returns a cached value by key", () => {
    const store = make();
    store.saveReport("a", { x: 1 });
    expect(store.getReport("a")).toEqual({ x: 1 });
    expect(store.getReport("b")).toBeUndefined();
  });
  it("counts calls per day and stops at the limit", () => {
    const store = make();
    expect([store.takeCall("2026-03-18", 2), store.takeCall("2026-03-18", 2), store.takeCall("2026-03-18", 2)]).toEqual([true, true, false]);
    expect(store.callsOn("2026-03-18")).toBe(2);
    expect(store.takeCall("2026-03-19", 2)).toBe(true);
    expect(store.takeCall("2026-03-20", 0)).toBe(false);
  });
});
