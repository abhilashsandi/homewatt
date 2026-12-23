// The only module that may talk to an MCP server. ESLint bans MCP clients everywhere else.
import { createMCPClient } from "@ai-sdk/mcp";
import type { z } from "zod";
import type { Redactor } from "@/lib/config/redact";
import * as s from "./schemas";

const CALL_TIMEOUT_MS = 30_000;

type Kind = "blocked" | "arguments" | "connection" | "tool" | "response";

/** Messages are already redacted. The original error is never attached, because it may hold the URL. */
export class HaError extends Error {
  override name = "HaError";
  constructor(
    readonly kind: Kind,
    message: string,
  ) {
    super(message);
  }
}

export type Connection = {
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
};
export type Connector = () => Promise<Connection>;
export type Gateway = ReturnType<typeof createGateway>;

export function mcpConnector(url: string, token?: string): Connector {
  return async () => {
    const client = await createMCPClient({
      transport: { type: "http", url, redirect: "error", ...(token && { headers: { Authorization: `Bearer ${token}` } }) },
      initializationOptions: { timeout: CALL_TIMEOUT_MS },
      clientName: "homewatt",
      onUncaughtError: () => {},
    });
    return {
      callTool: (name, args) => client.callTool({ name, arguments: args, options: { timeout: CALL_TIMEOUT_MS } }),
      close: () => client.close(),
    };
  };
}

function toolMessage(text: string): string {
  try {
    const body = JSON.parse(text) as { error?: string | { message?: string }; data?: { error?: string | { message?: string } } } | null;
    const error = body?.error ?? body?.data?.error;
    return (typeof error === "string" ? error : error?.message) ?? "the tool reported an error";
  } catch {
    return text;
  }
}

export function createGateway({ connect, redact }: { connect: Connector; redact: Redactor }) {
  let connection: Promise<Connection> | undefined;
  const fail = (kind: Kind, message: string) => new HaError(kind, redact(message).slice(0, 300));

  /** Every call goes through here: allowlist, then arguments, and only then the network. */
  async function callTool(name: string, args: unknown) {
    const schema = s.TOOL_ARGS.get(name);
    if (!schema) throw fail("blocked", `Tool "${name}" is not on the read-only allowlist.`);
    const parsed = schema.safeParse(args);
    if (!parsed.success) throw fail("arguments", `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => i.message).join("; ")}`);

    let raw: unknown;
    try {
      connection ??= connect();
      raw = await (await connection).callTool(name, parsed.data);
    } catch (error) {
      connection = undefined;
      throw fail("connection", `Could not reach the ha-mcp server: ${error instanceof Error ? error.message : "unknown error"}`);
    }

    const result = s.toolResult.safeParse(raw);
    const text = result.data?.content.find((c) => c.text !== undefined)?.text;
    if (!result.success || text === undefined) throw fail("response", `${name} returned no readable content.`);
    if (result.data.isError) throw fail("tool", `${name} failed: ${toolMessage(text)}`);

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw fail("response", `${name} did not return JSON.`);
    }
    const body = s.envelope.safeParse(json);
    if (!body.success) throw fail("response", `${name} returned an unexpected response.`);
    if (body.data.data.success === false) throw fail("tool", `${name} failed: ${toolMessage(text)}`);
    return body.data;
  }

  async function read<T extends z.ZodType>(schema: T, name: string, args: unknown) {
    const { data, metadata } = await callTool(name, args);
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw fail("response", `${name} returned an unexpected response at ${issue?.path.join(".") || "data"}.`);
    }
    return { ...(parsed.data as z.output<T> & object), timezone: metadata?.home_assistant_timezone };
  }

  return {
    callTool,
    statistics: (args: s.StatisticsArgs) => read(s.statisticsData, "ha_get_history", args),
    stateSummary: (args: Omit<s.HistoryArgs, "summary" | "offset" | "order">) => read(s.summaryData, "ha_get_history", { ...args, summary: true }),
    stateRows: (args: Omit<s.HistoryArgs, "summary">) => read(s.rowsData, "ha_get_history", args),
    search: (args: s.SearchArgs) => read(s.searchData, "ha_search", args),
    states: (args: s.StateArgs) => read(s.statesData, "ha_get_state", args),
    async close() {
      const open = connection;
      connection = undefined;
      await open?.then((c) => c.close()).catch(() => {});
    },
  };
}
