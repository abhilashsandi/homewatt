import { discover, writeLocalConfig } from "@/lib/discover";
import { gatewayFromEnv } from "@/lib/report/server";
import { run } from "./run";

void run(async (args) => {
  const gateway = gatewayFromEnv(process.env);
  try {
    const config = await discover(gateway);
    if (!config.devices.length) throw new Error("No cumulative energy sensors were found. Add runtime devices by hand, as in homewatt.config.example.json.");
    const text = `${JSON.stringify(config, null, 2)}\n`;
    if (args.includes("--write")) console.error(`Wrote ${writeLocalConfig(process.cwd(), text)}`);
    else process.stdout.write(text);
    console.error(`${config.devices.length} energy sensors found. Remove any that overlap, such as a main meter and the devices behind it.`);
  } finally {
    await gateway.close();
  }
});
