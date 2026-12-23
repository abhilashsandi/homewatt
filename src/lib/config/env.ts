import { z } from "zod";
import { ConfigError } from "./schema";

export type RawEnv = Record<string, string | undefined>;

export const isDryRun = (env: RawEnv) => env.DRY_RUN === "1" || env.DRY_RUN === "true";

const optional = z.string().optional();
const schema = z.object({
  HA_MCP_URL: z.url({ protocol: /^https?$/, error: "must be a full http(s) URL" }).optional(),
  HA_MCP_TOKEN: optional,
  PROVIDER: z.enum(["gemini", "anthropic"], { error: "must be gemini or anthropic" }).default("gemini"),
  MODEL_ID: optional,
  GOOGLE_GENERATIVE_AI_API_KEY: optional,
  ANTHROPIC_API_KEY: optional,
});

export type Env = ReturnType<typeof readEnv>;

/** Error messages name the variable only. Its value may be a secret. */
export function readEnv(raw: RawEnv) {
  const present = Object.fromEntries(Object.entries(raw).filter(([, v]) => v?.trim()));
  const parsed = schema.safeParse(present);
  if (!parsed.success) throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}.`).join("\n"));
  const e = parsed.data;
  const dryRun = isDryRun(raw);
  if (!dryRun && !e.HA_MCP_URL) throw new ConfigError("HA_MCP_URL is not set. Add it to .env.local, or start with --dry-run to see the demo.");
  return {
    dryRun,
    haMcpUrl: e.HA_MCP_URL,
    haMcpToken: e.HA_MCP_TOKEN,
    provider: e.PROVIDER,
    modelId: e.MODEL_ID,
    apiKey: e.PROVIDER === "gemini" ? e.GOOGLE_GENERATIVE_AI_API_KEY : e.ANTHROPIC_API_KEY,
  };
}
