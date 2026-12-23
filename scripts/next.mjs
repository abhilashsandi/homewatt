import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { launchPlan } from "./launch-plan.mjs";

const { args, env } = launchPlan(process.argv.slice(2), process.env);
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const child = spawn(process.execPath, [next, ...args], { stdio: "inherit", env });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
