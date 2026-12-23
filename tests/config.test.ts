import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import example from "../homewatt.config.example.json";
import committedSchema from "../homewatt.config.schema.json";
import { readEnv } from "@/lib/config/env";
import { configPath, loadConfig } from "@/lib/config/load";
import { createRedactor } from "@/lib/config/redact";
import { homeConfigSchema, parseHomeConfig } from "@/lib/config/schema";

const energy = (id: string, entityId: string, extra = {}) => ({ id, label: id, source: "energy", entityId, ...extra });

describe("AC-3 home config", () => {
  it("accepts the example and fills defaults", () => {
    expect(parseHomeConfig(example).devices.length).toBeGreaterThan(5);
    const minimal = parseHomeConfig({ devices: [energy("kiln", "sensor.demo_kiln")] });
    expect(minimal).toMatchObject({ timezone: null, topN: 5, pricePerKwh: null, spike: { baselineWeeks: 4, minBaselineWeeks: 3 } });
    expect(minimal.devices[0]).toMatchObject({ previous: [], gaps: [] });
  });

  it.each([
    [{ devices: [energy("kiln", "not an id")] }, "devices[0].entityId"],
    [{ devices: [energy("kiln", "sensor.demo_kiln")], topN: 0 }, "topN"],
    [{ devices: [energy("kiln", "sensor.demo_kiln")], tpoN: 3 }, "tpoN"],
    [{ devices: [energy("kiln", "sensor.demo_kiln")], timezone: "Mars/Base" }, "timezone"],
    [{ devices: [energy("kiln", "sensor.demo_kiln", { gaps: [{ from: "2026-02-10", to: "2026-02-01" }] })] }, "devices[0].gaps[0].to"],
    [{ devices: [energy("a", "sensor.demo_a"), energy("a", "sensor.demo_b")] }, "devices[1].id"],
    [{ devices: [energy("a", "sensor.demo_a")], spike: { baselineWeeks: 2, minBaselineWeeks: 3 } }, "spike.minBaselineWeeks"],
    [{ devices: [{ id: "a", label: "A", source: "runtime", entityId: "switch.demo_a", activeStates: [] }] }, "devices[0].activeStates"],
    [{ devices: [] }, "devices"],
  ])("names the bad field: %#", (config, field) => {
    expect(() => parseHomeConfig(config)).toThrow(field);
  });

  it("keeps the committed JSON Schema in sync", () => {
    expect(committedSchema).toEqual(JSON.parse(JSON.stringify(z.toJSONSchema(homeConfigSchema, { io: "input" }))));
  });
});

describe("AC-5 no double counting", () => {
  it("rejects one statistic used by two devices, including as history", () => {
    const devices = [energy("a", "sensor.demo_a"), energy("b", "sensor.demo_b", { previous: [{ entityId: "sensor.demo_a", until: "2026-01-01T00:00:00Z" }] })];
    expect(() => parseHomeConfig({ devices })).toThrow(/devices\[1\]\.previous\[0\]\.entityId.*counted twice/);
  });
  it("rejects two period variants of one meter", () => {
    const devices = [energy("a", "sensor.demo_kiln_energy_today"), energy("b", "sensor.demo_kiln_energy_this_month")];
    expect(() => parseHomeConfig({ devices })).toThrow(/same meter/);
  });
});

describe("AC-4 config path", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "hw-"));
  it("prefers HOMEWATT_CONFIG, then the local file, then the example", () => {
    const cwd = dir();
    expect(configPath({}, cwd)).toBe(join(cwd, "homewatt.config.example.json"));
    writeFileSync(join(cwd, "homewatt.config.local.json"), "{}");
    expect(configPath({}, cwd)).toBe(join(cwd, "homewatt.config.local.json"));
    expect(configPath({ HOMEWATT_CONFIG: "mine.json" }, cwd)).toBe(join(cwd, "mine.json"));
  });
  it("always uses the example in dry run", () => {
    expect(configPath({ DRY_RUN: "1", HOMEWATT_CONFIG: "mine.json" }, "/x")).toBe(join("/x", "homewatt.config.example.json"));
  });
  it("explains a missing file and broken JSON", () => {
    const cwd = dir();
    expect(() => loadConfig({}, cwd)).toThrow(/not found/);
    writeFileSync(join(cwd, "homewatt.config.local.json"), "{ nope");
    expect(() => loadConfig({}, cwd)).toThrow(/not valid JSON/);
  });
});

describe("AC-6 secrets", () => {
  const url = "http://ha.test:9583/private_abc123XYZ";
  it("needs a URL only outside dry run, and never echoes a bad one", () => {
    expect(readEnv({ DRY_RUN: "1" }).dryRun).toBe(true);
    expect(() => readEnv({})).toThrow(/HA_MCP_URL/);
    expect(() => readEnv({ HA_MCP_URL: "ha.test/private_abc" })).toThrow(/^(?!.*private_abc).*HA_MCP_URL/s);
    expect(() => readEnv({ HA_MCP_URL: url, PROVIDER: "other" })).toThrow(/PROVIDER/);
  });
  it("treats blank values as unset and picks the matching key", () => {
    const env = readEnv({ HA_MCP_URL: url, HA_MCP_TOKEN: "", PROVIDER: "anthropic", ANTHROPIC_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "g" });
    expect(env).toMatchObject({ haMcpToken: undefined, provider: "anthropic", apiKey: "k" });
    expect(readEnv({ HA_MCP_URL: url }).provider).toBe("gemini");
  });
  it("redacts the URL, its path, its host and the token in any encoding", () => {
    const redact = createRedactor([url, "tok/en+1"]);
    const text = `fetch ${url} failed; POST /private_abc123XYZ on ha.test:9583; ${encodeURIComponent(url)} Bearer tok/en+1 ${encodeURIComponent("tok/en+1")}`;
    expect(redact(text)).not.toMatch(/private_abc123XYZ|ha\.test|tok/);
  });
  it("leaves ordinary words alone when the host is one", () => {
    const redact = createRedactor(["http://homeassistant:9583/private_abc123XYZ"]);
    expect(redact("homeassistant.turn_off")).toBe("homeassistant.turn_off");
    expect(redact("at homeassistant:9583/private_abc123XYZ")).not.toMatch(/9583|private/);
  });
  it("uses no public env names", () => {
    expect(readFileSync("src/lib/config/env.ts", "utf8")).not.toMatch(/NEXT_PUBLIC_/);
  });
});
