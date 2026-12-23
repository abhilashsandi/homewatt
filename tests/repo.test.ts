import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const ignored = (path: string) => spawnSync("git", ["check-ignore", "-q", "--no-index", path]).status === 0;

describe("AC-1 ignore rules", () => {
  it.each(["homewatt.config.local.json", ".env", ".env.local", ".env.production", ".data/store.json"])("ignores %s", (path) => {
    expect(ignored(path)).toBe(true);
  });
  it.each([".env.example", "homewatt.config.example.json"])("tracks %s", (path) => {
    expect(ignored(path)).toBe(false);
  });
});
