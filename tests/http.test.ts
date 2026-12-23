import { describe, expect, it, vi } from "vitest";
import { createRedactor } from "@/lib/config/redact";
import { ConfigError } from "@/lib/config/schema";
import { HaError } from "@/lib/mcp/gateway";
import { handleReport, type HttpDeps } from "@/lib/report/http";
import { BadWeekError } from "@/lib/report/service";
import { launchPlan } from "../scripts/launch-plan.mjs";

type Report = ReturnType<HttpDeps["service"]>["report"];
const SECRET = "http://ha.test:9583/private_secretpath";
function setup(report = vi.fn<Report>(async () => ({ ok: true }))) {
  const log = vi.fn();
  const deps: HttpDeps = { service: () => ({ report }), redact: createRedactor([SECRET]), allowedHosts: undefined, log };
  const get = (headers: Record<string, string> = {}, query = "") => handleReport(new Request(`http://127.0.0.1:3000/api/report${query}`, { headers: { host: "127.0.0.1:3000", ...headers } }), deps);
  const post = (headers: Record<string, string> = {}, body = "{}") => handleReport(new Request("http://127.0.0.1:3000/api/report", { method: "POST", body, headers: { host: "127.0.0.1:3000", ...headers } }), deps);
  return { report, log, get, post, deps };
}

describe("AC-24 report API", () => {
  it("passes the week through, and only POST forces a new report", async () => {
    const { get, post, report } = setup();
    const response = await get({}, "?week=2026-03-02");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await post({}, '{"week":"2026-03-02"}');
    expect(report.mock.calls).toEqual([[{ week: "2026-03-02", force: false }], [{ week: "2026-03-02", force: true }]]);
  });
  it("answers bad input with 400", async () => {
    const bad = setup(vi.fn(async () => Promise.reject(new BadWeekError())));
    expect((await bad.get({}, "?week=x")).status).toBe(400);
    expect((await setup().post({}, "nope")).status).toBe(400);
    expect((await setup().post({}, '{"week":5}')).status).toBe(400);
  });
});

describe("AC-40 local only", () => {
  it.each(["localhost:3000", "127.0.0.1", "[::1]:3000"])("accepts host %s", async (host) => {
    expect((await setup().get({ host })).status).toBe(200);
  });
  it.each([[{ host: "evil.example" }], [{ host: "127.0.0.1.evil.example" }], [{ origin: "http://evil.example" }], [{ origin: "null" }], [{ "sec-fetch-site": "cross-site" }]])("refuses %j", async (headers) => {
    const { get, post, report } = setup();
    expect((await get(headers)).status).toBe(403);
    expect((await post(headers)).status).toBe(403);
    expect(report).not.toHaveBeenCalled();
  });
  it("allows extra hosts only when configured", async () => {
    const { deps } = setup();
    const request = () => new Request("http://demo.test/api/report", { headers: { host: "demo.test" } });
    expect((await handleReport(request(), deps)).status).toBe(403);
    expect((await handleReport(request(), { ...deps, allowedHosts: "other.test, demo.test" })).status).toBe(200);
  });
  it("binds to loopback unless told otherwise", () => {
    expect(launchPlan(["dev"], {}).args).toEqual(["dev", "-H", "127.0.0.1"]);
    expect(launchPlan(["start", "-H", "0.0.0.0", "-p", "4000"], {}).args).toEqual(["start", "-H", "0.0.0.0", "-p", "4000"]);
    expect(launchPlan(["start", "--hostname=::1"], {}).args).toEqual(["start", "--hostname=::1"]);
  });
});

describe("AC-41 launcher", () => {
  it("turns --dry-run into DRY_RUN=1, also when npm swallows the flag", () => {
    expect(launchPlan(["dev", "--dry-run"], {})).toMatchObject({ args: ["dev", "-H", "127.0.0.1"], env: { DRY_RUN: "1", NEXT_TELEMETRY_DISABLED: "1" } });
    expect(launchPlan(["dev"], { npm_config_dry_run: "true" }).env.DRY_RUN).toBe("1");
    expect(launchPlan(["dev"], {}).env.DRY_RUN).toBeUndefined();
  });
  it("loads the network guard in dry run only", () => {
    expect(launchPlan(["dev"], { DRY_RUN: "1", NODE_OPTIONS: "--trace-warnings" }).env.NODE_OPTIONS).toMatch(/^--trace-warnings --require ".*\/scripts\/netguard\.cjs"$/);
    expect(launchPlan(["dev"], {}).env.NODE_OPTIONS).toBeUndefined();
  });
});

describe("AC-6 API errors", () => {
  it.each([
    [new ConfigError("HA_MCP_URL is not set."), 500, "config"],
    [new HaError("connection", "Could not reach the ha-mcp server"), 502, "connection"],
    [new HaError("tool", "ha_get_history failed"), 502, "connection"],
    [new Error(`failed at ${SECRET}`), 500, "internal"],
  ])("maps %s", async (error, status, code) => {
    const { get, log } = setup(vi.fn(async () => Promise.reject(error)));
    const response = await get();
    const text = await response.text();
    expect(response.status).toBe(status);
    expect(JSON.parse(text)).toMatchObject({ error: { code } });
    expect(text + JSON.stringify(log.mock.calls)).not.toMatch(/secretpath|ha\.test/);
  });
  it("redacts a secret that reaches a successful response", async () => {
    const { get } = setup(vi.fn(async () => ({ notes: [{ text: `see ${SECRET}` }] })));
    expect(await (await get()).text()).not.toMatch(/secretpath/);
  });
  it("covers errors thrown while the service is created", async () => {
    const { deps } = setup();
    const service = () => {
      throw new ConfigError("devices[0].entityId: bad");
    };
    expect(await (await handleReport(new Request("http://localhost/api/report"), { ...deps, service })).json()).toMatchObject({ error: { code: "config", message: expect.stringContaining("devices[0].entityId") } });
  });
});
