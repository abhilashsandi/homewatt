import { join } from "node:path";
import { isDryRun, readEnv, type RawEnv } from "@/lib/config/env";
import { loadConfig } from "@/lib/config/load";
import { createRedactor } from "@/lib/config/redact";
import { ConfigError } from "@/lib/config/schema";
import { DEMO_NOW, demoConnector, demoModel, seedDemoStore } from "@/lib/demo/demo";
import { createTextModel } from "@/lib/llm/model";
import { createGateway, mcpConnector } from "@/lib/mcp/gateway";
import { fileStore, memoryStore, type Store } from "@/lib/store/store";
import { createService, type Service } from "./service";

// Kept on globalThis so the dry-run store survives hot reloads.
const shared = globalThis as typeof globalThis & { homewattStore?: Store };

export const redactorFor = (env: RawEnv) => createRedactor([env.HA_MCP_URL, env.HA_MCP_TOKEN, env.GOOGLE_GENERATIVE_AI_API_KEY, env.ANTHROPIC_API_KEY]);

export function gatewayFromEnv(raw: RawEnv) {
  const env = readEnv(raw);
  return createGateway({ connect: env.dryRun || !env.haMcpUrl ? demoConnector() : mcpConnector(env.haMcpUrl, env.haMcpToken), redact: redactorFor(raw) });
}

export function serviceFromEnv(raw: RawEnv, cwd: string): Service {
  const config = loadConfig(raw, cwd);
  if (isDryRun(raw)) {
    if (!shared.homewattStore) {
      shared.homewattStore = memoryStore();
      seedDemoStore(shared.homewattStore, config);
    }
    return createService({ config, connect: demoConnector(), redact: (t) => t, store: shared.homewattStore, model: demoModel, now: () => DEMO_NOW, dryRun: true });
  }
  const env = readEnv(raw);
  if (!env.haMcpUrl) throw new ConfigError("HA_MCP_URL is not set.");
  shared.homewattStore ??= fileStore(join(cwd, ".data"));
  return createService({
    config,
    connect: mcpConnector(env.haMcpUrl, env.haMcpToken),
    redact: redactorFor(raw),
    store: shared.homewattStore,
    model: createTextModel(env),
    now: Date.now,
    dryRun: false,
  });
}
