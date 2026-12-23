import { serviceFromEnv } from "@/lib/report/server";
import { run } from "./run";

void run(async () => {
  const { week, saved } = await serviceFromEnv(process.env, process.cwd()).snapshot();
  console.log(`Week ${week.start} to ${week.end}`);
  for (const { label, snapshot } of saved) console.log(`- ${label}: ${snapshot?.hours == null ? "no data" : `${snapshot.hours.toFixed(1)} hours, ${Math.floor(snapshot.coverage * 100)}% covered`}`);
  if (!saved.length) console.log("No runtime devices are configured, so there is nothing to save.");
});
