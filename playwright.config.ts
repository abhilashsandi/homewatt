import { rmSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// The server appends every blocked connection here. The e2e expects the file not to exist.
export const NETGUARD_LOG = "node_modules/.cache/netguard-e2e.log";
if (!process.env.TEST_WORKER_INDEX) rmSync(NETGUARD_LOG, { force: true });

const url = "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "e2e",
  forbidOnly: !!process.env.CI,
  use: { ...devices["Desktop Chrome"], baseURL: url },
  // Needs `npm run build` first.
  webServer: { command: "npm run start -- --dry-run -p 3100", url, env: { NETGUARD_LOG }, reuseExistingServer: false, timeout: 60_000 },
});
