/**
 * Works out how to start Next.js.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 */
export function launchPlan(argv, env) {
  // PowerShell drops the "--" in `npm run dev -- --dry-run`, and npm then keeps the flag for itself.
  const dryRun = argv.includes("--dry-run") || env.npm_config_dry_run === "true";
  const args = argv.filter((a) => a !== "--dry-run");
  // The app has no login, so it stays on this computer unless a host is given.
  if (!args.some((a) => a === "-H" || a.startsWith("--hostname"))) args.push("-H", "127.0.0.1");
  /** @type {Record<string, string | undefined>} */
  const planned = { ...env, NEXT_TELEMETRY_DISABLED: "1", ...(dryRun && { DRY_RUN: "1" }) };
  return { args, env: planned };
}
