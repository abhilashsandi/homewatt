import { stringify } from "yaml";
import type { Facts } from "./facts";
import type { Reply } from "./narrative";

type Item = Facts["spikes"][number];
const amount = (d: object) => ("kwh" in d ? `${String(d.kwh)} kWh` : "hours" in d ? `${String(d.hours)} hours` : "");
const usual = (d: object) => ("usualKwh" in d ? `${String(d.usualKwh)} kWh` : "usualHours" in d ? `${String(d.usualHours)} hours` : "");
const devices = (n: number) => `${n} ${n === 1 ? "device" : "devices"}`;

const notify = (title: string, message: string) => [{ action: "persistent_notification.create", data: { title, message } }];

function stoppedMeter(factId: string, device: string, label: string): Reply["suggestions"][number] {
  return {
    factId,
    title: `Tell me when the ${label} meter stops`,
    why: `The ${label} meter stood still, and data lost while it is down may never come back.`,
    yaml: stringify({
      alias: `${label} meter stopped`,
      triggers: [{ trigger: "state", entity_id: `<${device}>`, for: { hours: 48 } }],
      actions: notify("Energy meter stopped", `No new readings from ${label} for two days.`),
      mode: "single",
    }),
  };
}

function weeklyCheck(spike: Item): Reply["suggestions"][number] {
  return {
    factId: spike.factId,
    title: `Remind me to check ${spike.label}`,
    why: `${spike.label} used more than usual, so a weekly look at its schedule may help.`,
    yaml: stringify({
      alias: `Weekly check of ${spike.label}`,
      triggers: [{ trigger: "time", at: "09:00:00" }],
      conditions: [{ condition: "time", weekday: ["mon"] }],
      actions: notify("Weekly energy check", `Look at the schedule and settings of ${spike.label}.`),
      mode: "single",
    }),
  };
}

/** The report without a model. It must pass the same checks as model output. */
export function templateNarrative(facts: Facts): Reply {
  const { topConsumers: top, spikes, runtime, notes } = facts;
  const first = top[0];
  const lead = spikes[0];
  const missing = notes.filter((n) => ["flat", "quiet", "gap", "coverage", "no-data", "problem"].includes(n.issue));

  const headline = lead
    ? `${lead.label} used more than usual`
    : first
      ? `${first.label} used the most energy, with nothing unusual`
      : facts.devicesReporting
        ? "Runtime only this week"
        : "No data for this week";

  const summary = [
    `This report covers ${facts.devicesReporting} of ${devices(facts.devicesConfigured)}.`,
    top.length ? `The ${devices(facts.devicesWithKwh)} with energy readings used ${facts.trackedKwh} kWh${"trackedCost" in facts ? `, about ${facts.trackedCost?.toFixed(2)} ${facts.currency}` : ""}.` : "None of them reported energy in kWh.",
    first && `${first.label} came first with ${amount(first)}${first.estimated ? " (an estimate)" : ""}.`,
    lead && `${lead.label} stood out at ${amount(lead)}, against a usual ${usual(lead)}.`,
    missing.length > 0 && "Some data may be missing, so see the data notes below.",
  ]
    .filter(Boolean)
    .join(" ");

  const highlights = [
    ...spikes.slice(0, 3).map((s) => ({ factId: s.factId, text: `${s.label}: ${amount(s)} this week, ${usual(s)} in a usual week.` })),
    ...runtime.filter((r) => !spikes.some((s) => s.device === r.device)).slice(0, 2).map((r) => ({ factId: r.factId, text: `${r.label} ran for ${amount(r)}.` })),
  ];

  const stopped = notes.filter((n) => n.issue === "flat" || n.issue === "quiet").flatMap((n) => (n.device && n.label ? [stoppedMeter(n.factId, n.device, n.label)] : []));
  return { headline, summary, highlights, suggestions: [...spikes.slice(0, 2).map(weeklyCheck), ...stopped].slice(0, 3) };
}
