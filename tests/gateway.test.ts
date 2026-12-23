import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ESLint } from "eslint";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRedactor } from "@/lib/config/redact";
import { createGateway, HaError, mcpConnector } from "@/lib/mcp/gateway";

const text = (value: unknown, isError = false) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }], isError });
const envelope = (data: object) => ({ data: { success: true, ...data }, metadata: { home_assistant_timezone: "Europe/Berlin" } });

function fake(result: unknown = text(envelope({ entities: [] }))) {
  const callTool = vi.fn(async () => result);
  const connect = vi.fn(async () => ({ callTool, close: async () => {} }));
  return { gateway: createGateway({ connect, redact: createRedactor(["http://ha.test:9583/private_secretpath"]) }), connect, callTool };
}

const stats = {
  source: "statistics" as const,
  entity_ids: ["sensor.demo_kiln"],
  start_time: "2026-03-02T05:00:00.000Z",
  end_time: "2026-03-09T04:00:00.000Z",
  period: "hour" as const,
  statistic_types: ["change" as const],
  limit: 1000,
};

describe("AC-8 allowlist", () => {
  it.each(["ha_call_service", "ha_config_set_automation", "ha_restart", "HA_GET_HISTORY", "", "__proto__", "constructor"])("refuses %s before connecting", async (tool) => {
    const { gateway, connect } = fake();
    await expect(gateway.callTool(tool, {})).rejects.toMatchObject({ kind: "blocked" });
    expect(connect).not.toHaveBeenCalled();
  });
  it.each([
    ["ha_get_history", stats],
    ["ha_get_state", { entity_id: ["sensor.demo_kiln"] }],
    ["ha_search", { query: "energy", domain_filter: "sensor", limit: 10 }],
  ])("allows %s", async (tool, args) => {
    const { gateway, callTool } = fake();
    await gateway.callTool(tool, args);
    expect(callTool).toHaveBeenCalledWith(tool, args);
  });
});

describe("AC-9 arguments", () => {
  it.each([
    ["ha_get_history", { ...stats, target: { area_id: "x" } }],
    ["ha_get_history", { ...stats, limit: 1001 }],
    ["ha_get_history", { ...stats, start_time: "yesterday" }],
    ["ha_get_history", { ...stats, statistic_types: ["sum"] }],
    ["ha_get_state", { entity_id: ["sensor.demo"], extra: 1 }],
    ["ha_search", { query: "x", include_config: true }],
    ["ha_search", null],
  ])("rejects bad arguments for %s before connecting (%#)", async (tool, args) => {
    const { gateway, connect } = fake();
    await expect(gateway.callTool(tool, args)).rejects.toMatchObject({ kind: "arguments" });
    expect(connect).not.toHaveBeenCalled();
  });
});

describe("AC-10 one MCP client", () => {
  const eslint = new ESLint();
  const lint = async (code: string, filePath: string) => (await eslint.lintText(code, { filePath }))[0]?.messages.map((m) => m.ruleId) ?? [];
  it("bans MCP clients outside the gateway, including dynamic imports", async () => {
    const code = 'import { createMCPClient } from "@ai-sdk/mcp";\nexport const x = createMCPClient;\n';
    expect(await lint(code, "src/lib/report/service.ts")).toContain("no-restricted-imports");
    expect(await lint(code, "src/components/x.ts")).toContain("no-restricted-imports");
    expect(await lint('export const x = import("@modelcontextprotocol/sdk/client");\n', "src/cli/x.ts")).toContain("no-restricted-syntax");
    expect(await lint(code, "src/lib/mcp/gateway.ts")).toEqual([]);
  }, 60_000);
});

describe("AC-11 responses", () => {
  const read = (result: unknown) => fake(result).gateway.statistics(stats);
  it("returns validated statistics with the timezone", async () => {
    const rows = [{ start: 1, end: 2, change: 0.5, sum: 9 }];
    const result = await read(text(envelope({ entities: [{ entity_id: "sensor.demo_kiln", statistics: rows, unit_of_measurement: "kWh", has_more: false }] })));
    expect(result).toMatchObject({ timezone: "Europe/Berlin", entities: [{ entity_id: "sensor.demo_kiln", statistics: [{ start: 1, change: 0.5 }] }] });
  });
  it.each([
    ["not JSON", text("<html>")],
    ["a wrong shape", text(envelope({ entities: [{ entity_id: 5 }] }))],
    ["no content", { content: [] }],
  ])("rejects %s", async (_name, result) => {
    await expect(read(result)).rejects.toMatchObject({ kind: "response" });
  });
  it("turns tool failures into errors, with the message redacted", async () => {
    const message = "cannot reach http://ha.test:9583/private_secretpath";
    for (const result of [text({ success: false, error: { message } }, true), text({ data: { success: false, error: message } }), text(message, true)]) {
      const error = await read(result).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HaError);
      expect(error).toMatchObject({ kind: "tool" });
      expect((error as Error).message).toMatch(/cannot reach/);
      expect((error as Error).message).not.toMatch(/secretpath|ha\.test/);
    }
  });
});

describe("AC-6 real transport", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  it("sends the bearer token, calls the tool, and hides the URL when the server fails", async () => {
    const seen: { auth?: string; path?: string; methods: string[] } = { methods: [] };
    let broken = false;
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c)).on("end", () => {
        if (broken || !body) return void res.writeHead(broken ? 500 : 405).end(broken ? `boom ${req.url}` : "");
        const rpc = JSON.parse(body) as { id?: number; method: string };
        Object.assign(seen, { auth: req.headers.authorization, path: req.url });
        seen.methods.push(rpc.method);
        const reply = (value: object) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, ...value }));
        if (rpc.id === undefined) return void res.writeHead(202).end();
        if (rpc.method === "initialize") return void reply({ result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1" } } });
        if (rpc.method === "tools/call") return void reply({ result: text(envelope({ entities: [] })) });
        reply({ error: { code: -32601, message: "Method not found" } });
      });
    }).listen(0, "127.0.0.1");
    await new Promise((r) => server?.once("listening", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/private_secretpath`;
    const make = () => createGateway({ connect: mcpConnector(url, "bearer-token-1"), redact: createRedactor([url, "bearer-token-1"]) });

    const gateway = make();
    expect(await gateway.statistics(stats)).toMatchObject({ entities: [], timezone: "Europe/Berlin" });
    await gateway.close();
    expect(seen).toMatchObject({ auth: "Bearer bearer-token-1", path: "/private_secretpath" });
    expect(seen.methods).toContain("tools/call");

    broken = true;
    const error = (await make().statistics(stats).catch((e: unknown) => e)) as HaError;
    expect(error.kind).toBe("connection");
    expect(JSON.stringify([error.message, error.stack, error.cause])).not.toMatch(/secretpath|bearer-token|127\.0\.0\.1/);
  });
});
