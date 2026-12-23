"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ApiError, ReportView as Report } from "@/lib/report/types";
import { ReportView } from "./report-view";
import { WeekPicker } from "./week-picker";

async function request(url: string, init: RequestInit): Promise<Report> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new Error("HomeWatt did not answer. Check that it is still running in the terminal.");
  }
  const body = (await response.json().catch(() => null)) as Report | ApiError | null;
  if (!response.ok || !body || "error" in body) throw new Error(body && "error" in body ? body.error.message : "HomeWatt sent an unreadable answer.");
  return body;
}

const button = "inline-flex h-10 items-center rounded-md px-4 text-sm font-medium";

function Loading() {
  return (
    <div className="py-4">
      <p role="status" className="text-muted">Reading your history from Home Assistant…</p>
      <div aria-hidden className="mt-8 grid animate-pulse gap-5">
        {["w-3/4 h-10", "w-full h-5", "w-5/6 h-5", "w-full h-3 mt-10", "w-2/3 h-3", "w-1/2 h-3"].map((size) => (
          <div key={size} className={`rounded bg-panel ${size}`} />
        ))}
      </div>
    </div>
  );
}

function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="max-w-prose py-4">
      <div role="alert">
        <h1 className="text-2xl font-semibold">The report could not be made</h1>
        <p className="mt-3 whitespace-pre-line">{message}</p>
      </div>
      <button type="button" onClick={onRetry} className={`${button} mt-6 bg-accent text-paper hover:opacity-90`}>
        Try again
      </button>
    </div>
  );
}

export function ReportPage() {
  const client = useQueryClient();
  const [week, setWeek] = useState<string | null>(null);
  const report = useQuery({
    queryKey: ["report", week],
    queryFn: ({ signal }) => request(week ? `/api/report?week=${week}` : "/api/report", { signal }),
  });
  const regenerate = useMutation({
    mutationFn: (picked: string | null) =>
      request("/api/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(picked ? { week: picked } : {}) }),
    onSuccess: (data, picked) => client.setQueryData(["report", picked], data),
  });

  const latest = client.getQueryData<Report>(["report", null]);
  const weeks = report.data?.weeks ?? latest?.weeks;
  const selected = week ?? latest?.week.start;
  const pick = (start: string) => {
    regenerate.reset();
    setWeek(start === latest?.week.start ? null : start);
  };

  return (
    <div className="mx-auto max-w-4xl px-5 sm:px-8">
      {report.data?.dryRun && <p className="mt-4 rounded-md bg-panel px-4 py-2 text-sm">Demo data. This is a dry run, and nothing here comes from a real home.</p>}
      <div className="flex min-h-20 flex-wrap items-center justify-between gap-4 py-5">
        <p className="font-semibold tracking-tight">HomeWatt</p>
        {weeks && selected && (
          <div className="flex flex-wrap gap-3">
            <WeekPicker weeks={weeks} value={selected} onChange={pick} />
            {/* Stays focusable while working, so keyboard users keep their place. */}
            <button
              type="button"
              aria-disabled={regenerate.isPending || !report.data}
              onClick={() => !regenerate.isPending && report.data && regenerate.mutate(week)}
              className={`${button} bg-accent text-paper hover:opacity-90 aria-disabled:opacity-60`}
            >
              {regenerate.isPending ? "Regenerating…" : "Regenerate"}
            </button>
          </div>
        )}
      </div>
      <main className="pt-4 pb-10">
        {regenerate.isError && (
          <p role="alert" className="mb-8 rounded-md border border-alert px-4 py-3">
            Regenerating failed. {regenerate.error.message}
          </p>
        )}
        {report.isPending ? <Loading /> : report.isError ? <Failure message={report.error.message} onRetry={() => void report.refetch()} /> : <ReportView report={report.data} />}
      </main>
    </div>
  );
}
