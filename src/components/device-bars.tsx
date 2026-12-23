import type { DeviceReport } from "@/lib/report/types";
import { amount, money } from "./format";

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="rounded border border-rule px-1.5 py-px text-xs text-muted">{children}</span>;
}

/** One bar per device on a shared scale. The notch marks the usual week. */
export function DeviceBars({ devices, currency }: { devices: DeviceReport[]; currency: string }) {
  const max = Math.max(1e-9, ...devices.flatMap((d) => [d.value ?? 0, d.usual ?? 0]));
  const percent = (value: number) => `${(value / max) * 100}%`;
  return (
    <ol className="grid gap-5">
      {devices.map((d) => (
        <li key={d.id}>
          <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="flex flex-wrap items-baseline gap-2">
              <span className="font-medium">{d.label}</span>
              {d.estimated && <Tag>Estimate</Tag>}
              {!d.complete && d.value !== null && <Tag>Partial, {Math.floor(d.coverage * 100)}% covered</Tag>}
            </span>
            <span>
              {d.value === null ? <span className="text-muted">No data</span> : <strong className="font-semibold">{amount(d.value, d.unit)}</strong>}
              {d.cost !== null && <span className="text-muted"> · {money(d.cost, currency)}</span>}
            </span>
          </div>
          <div aria-hidden className="relative h-3 rounded-sm bg-panel">
            <div className={`h-full rounded-sm ${d.spike ? "bg-alert" : "bg-meter"}`} style={{ width: percent(d.value ?? 0) }} />
            {d.usual !== null && <div className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `min(${percent(d.usual)}, calc(100% - 2px))` }} />}
          </div>
          <p className="mt-1.5 text-sm text-muted">{d.usual === null ? "No usual week yet" : `Usually ${amount(d.usual, d.unit)}`}</p>
        </li>
      ))}
    </ol>
  );
}
