import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { isDryRun, type RawEnv } from "./env";
import { ConfigError, parseHomeConfig, type HomeConfig } from "./schema";

export const LOCAL_CONFIG = "homewatt.config.local.json";
export const EXAMPLE_CONFIG = "homewatt.config.example.json";

export function configPath(env: RawEnv, cwd: string): string {
  // The demo fixtures only exist for the example devices.
  if (isDryRun(env)) return join(cwd, EXAMPLE_CONFIG);
  if (env.HOMEWATT_CONFIG) return resolve(/* turbopackIgnore: true */ cwd, env.HOMEWATT_CONFIG);
  const local = join(cwd, LOCAL_CONFIG);
  return existsSync(local) ? local : join(cwd, EXAMPLE_CONFIG);
}

export function loadConfig(env: RawEnv, cwd: string): HomeConfig {
  const path = configPath(env, cwd);
  let text: string;
  try {
    text = readFileSync(/* turbopackIgnore: true */ path, "utf8");
  } catch {
    throw new ConfigError(`Config file ${basename(path)} was not found or could not be read.`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ConfigError(`Config file ${basename(path)} is not valid JSON.`);
  }
  return parseHomeConfig(json);
}
