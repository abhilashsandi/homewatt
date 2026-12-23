import type { FallbackReason, NarrativeView, ReportView as Report } from "@/lib/report/types";
import { DeviceBars } from "./device-bars";
import { amount, dayLabel, integer, money } from "./format";
import { Section } from "./section";
import { Suggestions } from "./suggestions";

const REASONS: Record<FallbackReason, string> = {
  "no-key": "There is no API key, so this text comes from a template.",
  limit: "The daily limit for model calls is used up.",
  invalid: "The model's text did not pass the fact check.",
  "cut-short": "The model ran out of room. Raise llm.maxOutputTokens in the home config.",
  unavailable: "The model could not be reached. Check the API key and the connection.",
};

function sourceLine(n: NarrativeView) {
  const parts = [n.reason && REASONS[n.reason]];
  if (n.source === "template") {
    if (n.reason !== "no-key") parts.push("This text comes from a template.");
  } else {
    if (n.reason) parts.push("Showing the earlier report.");
    parts.push(`Words by ${n.model ?? "a model"}. Numbers by HomeWatt.`);
  }
  const tokens = n.tokens.input + n.tokens.output;
  if (n.model) parts.push(`${integer(tokens)} tokens for this report${n.cached ? ", saved earlier" : ""}. ${n.callsToday} of ${n.maxCallsPerDay} calls today.`);
  return parts.filter(Boolean).join(" ");
}

function Spikes({ report }: { report: Report }) {
  if (!report.spikes.length) {
    const tested = report.devices.filter((d) => d.usual !== null && d.complete).length;
    return <p className="text-muted">{tested ? `Nothing unusual in the ${tested === 1 ? "one device" : `${tested} devices`} with enough history.` : "There is not enough history yet to say what is unusual."}</p>;
  }
  return (
    <table className="w-full text-left">
      <thead className="text-sm text-muted">
        <tr>
          <th scope="col" className="pb-2 font-normal">Device</th>
          <th scope="col" className="pb-2 text-right font-normal">This week</th>
          <th scope="col" className="pb-2 text-right font-normal">Usual</th>
          <th scope="col" className="pb-2 text-right font-normal">Difference</th>
        </tr>
      </thead>
      <tbody>
        {report.spikes.map((d) => (
          <tr key={d.id} className="border-t border-rule">
            <th scope="row" className="py-3 pr-3 font-medium">{d.label}</th>
            <td className="py-3 text-right text-xl font-semibold text-alert-ink">{amount(d.value ?? 0, d.unit)}</td>
            <td className="py-3 pl-3 text-right">{amount(d.usual ?? 0, d.unit)}</td>
            <td className="py-3 pl-3 text-right">{d.ratio === null ? "Usually none" : `${d.ratio.toFixed(1)}×`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ReportView({ report }: { report: Report }) {
  const { coverage, narrative: n } = report;
  const empty = coverage.reporting === 0;
  const partial = coverage.complete < coverage.configured;

  return (
    <article>
      <header className="grid gap-x-12 gap-y-6 pb-10 md:grid-cols-[1fr_auto]">
        <div>
          <h1 className="max-w-[24ch] text-3xl leading-tight font-semibold sm:text-4xl">{empty ? "No readings for this week" : n.headline}</h1>
          <p className="mt-4 max-w-prose text-lg leading-relaxed">
            {empty ? "Home Assistant returned nothing for any configured device. The data notes below may say why, or you can pick another week." : n.summary}
          </p>
          {!empty && n.highlights.length > 0 && (
            <ul className="mt-4 grid max-w-prose list-disc gap-1 pl-5">
              {n.highlights.map((h) => (
                <li key={`${h.factId}${h.text}`}>{h.text}</li>
              ))}
            </ul>
          )}
        </div>
        {report.trackedKwh > 0 && (
          <div className="md:text-right">
            <p className="text-5xl font-semibold tracking-tight">{report.trackedKwh.toFixed(1)}</p>
            <p className="text-muted">kWh across tracked devices</p>
            {report.trackedCost !== null && <p className="mt-1 text-lg">{money(report.trackedCost, report.currency)}</p>}
          </div>
        )}
        <p className="text-sm text-muted md:col-span-2">
          {partial && <span className="mr-2 rounded bg-panel px-2 py-1 font-medium text-ink">Partial data</span>}
          {coverage.reporting} of {coverage.configured} devices reported, {coverage.complete} with complete data. Totals cover these devices only, not your whole home.
        </p>
      </header>

      {report.top.length > 0 && (
        <Section title="Top consumers" aside="The notch marks a usual week">
          <DeviceBars devices={report.top} currency={report.currency} />
          {report.others.count > 0 && (
            <p className="mt-5 text-sm text-muted">
              {report.others.count} more {report.others.count === 1 ? "device" : "devices"} used {amount(report.others.kwh, "kwh")}{report.others.count > 1 && " together"}.
            </p>
          )}
        </Section>
      )}

      {!empty && (
        <Section title="Unusual use">
          <Spikes report={report} />
        </Section>
      )}

      {report.runtime.length > 0 && (
        <Section title="Runtime" aside="Hours only, for devices without a wattage">
          <DeviceBars devices={report.runtime} currency={report.currency} />
        </Section>
      )}

      <Section title="Data quality">
        {report.notes.length ? (
          <ul className="grid gap-3">
            {report.notes.map((note) => (
              <li key={`${note.kind}${note.deviceId ?? ""}`} className="max-w-prose">
                {note.label && <strong className="font-medium">{note.label}: </strong>}
                {note.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">All devices reported complete data.</p>
        )}
      </Section>

      <Section title="Suggested automations" aside="For you to review. HomeWatt cannot change your home.">
        <Suggestions items={n.suggestions} />
      </Section>

      <Section title="This week so far" aside={`Since ${dayLabel(report.soFar.start)}. Not compared with anything yet.`}>
        <dl className="grid gap-x-10 gap-y-2 sm:grid-cols-2">
          {report.soFar.rows.map((row) => (
            <div key={row.id} className="flex justify-between gap-4 border-b border-rule pb-2">
              <dt>{row.label}</dt>
              <dd>
                {row.value === null ? <span className="text-muted">No readings</span> : amount(row.value, row.unit)}
                {row.estimated && row.value !== null && <span className="text-muted"> est.</span>}
              </dd>
            </div>
          ))}
        </dl>
      </Section>

      <footer className="border-t border-rule py-6 text-sm text-muted">
        <p>{sourceLine(n)}</p>
      </footer>
    </article>
  );
}
