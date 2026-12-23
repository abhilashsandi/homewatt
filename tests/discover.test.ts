import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseHomeConfig } from "@/lib/config/schema";
import { demoConnector } from "@/lib/demo/demo";
import { discover, writeLocalConfig } from "@/lib/discover";
import { createGateway } from "@/lib/mcp/gateway";

const LOCAL = "homewatt.config.local.json";

describe("AC-7 discover", () => {
  it("finds energy meters once each, with only read tools", async () => {
    const used = new Set<string>();
    const connect = async () => {
      const real = await demoConnector()();
      return { ...real, callTool: (name: string, args: Record<string, unknown>) => (used.add(name), real.callTool(name, args)) };
    };
    const config = parseHomeConfig(await discover(createGateway({ connect, redact: (t) => t })));
    const ids = config.devices.map((d) => d.entityId);
    expect(ids).toContain("sensor.demo_ev_charger_energy");
    expect(ids.filter((id) => id.includes("dehumidifier"))).toEqual(["sensor.demo_dehumidifier_energy_this_month"]);
    expect(ids.join()).not.toMatch(/price/);
    expect([...used].sort()).toEqual(["ha_get_state", "ha_search"]);
  });

  const repo = (ignore: string) => {
    const dir = mkdtempSync(join(tmpdir(), "hw-disc-"));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    writeFileSync(join(dir, ".gitignore"), ignore);
    return dir;
  };
  it("writes only the ignored local file, and never over an existing one", () => {
    const dir = repo(LOCAL);
    writeLocalConfig(dir, "{}");
    expect(readFileSync(join(dir, LOCAL), "utf8")).toBe("{}");
    expect(() => writeLocalConfig(dir, "{1}")).toThrow(/already exists/);
  });
  it("refuses when git would track the file", () => {
    const dir = repo("");
    expect(() => writeLocalConfig(dir, "{}")).toThrow(/not ignored/);
    expect(existsSync(join(dir, LOCAL))).toBe(false);
    const forced = repo(LOCAL);
    writeFileSync(join(forced, LOCAL), "old");
    execFileSync("git", ["add", "-f", LOCAL], { cwd: forced });
    execFileSync("git", ["rm", "-q", "--cached", ".gitignore", "--ignore-unmatch"], { cwd: forced });
    expect(() => writeLocalConfig(forced, "{}")).toThrow();
    expect(readFileSync(join(forced, LOCAL), "utf8")).toBe("old");
  });
});
