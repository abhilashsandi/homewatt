import { existsSync } from "node:fs";
import { ConfigError } from "@/lib/config/schema";
import { HaError } from "@/lib/mcp/gateway";
import { redactorFor } from "@/lib/report/server";

/** Loads the same env files as the app, runs a command, and prints only redacted errors. */
export async function run(command: (args: string[]) => Promise<void>) {
  const args = process.argv.slice(2);
  if (args.includes("--dry-run") || process.env.npm_config_dry_run === "true") process.env.DRY_RUN = "1";
  // The first file wins, because values already set are kept.
  for (const file of [".env.local", ".env"]) if (existsSync(file)) process.loadEnvFile(file);
  try {
    await command(args);
  } catch (error) {
    const known = error instanceof ConfigError || error instanceof HaError || error instanceof Error;
    console.error(redactorFor(process.env)(known ? error.message : "Unknown error"));
    process.exitCode = 1;
  }
}
