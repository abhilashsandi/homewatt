// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import example from "../homewatt.config.example.json";
import { ReportPage } from "@/components/report-page";
import { Providers } from "@/app/providers";
import { parseHomeConfig } from "@/lib/config/schema";
import { DEMO_NOW, demoConnector, demoModel, seedDemoStore } from "@/lib/demo/demo";
import { createService } from "@/lib/report/service";
import type { ReportView } from "@/lib/report/types";
import { memoryStore } from "@/lib/store/store";

let demo: ReportView;
beforeAll(async () => {
  const config = parseHomeConfig(example);
  const store = memoryStore();
  seedDemoStore(store, config);
  demo = await createService({ config, connect: demoConnector(), redact: (t) => t, store, model: demoModel, now: () => DEMO_NOW, dryRun: true }).report({});
  // jsdom lacks these, and Radix Select needs them.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => {};
});

type Reply = { status?: number; body: unknown } | "pending" | "offline";
const fetchMock = vi.fn<typeof fetch>();
function show(...replies: Reply[]) {
  for (const r of replies) {
    if (r === "pending") fetchMock.mockReturnValueOnce(new Promise(() => {}));
    else if (r === "offline") fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    else fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(r.body), { status: r.status ?? 200 }));
  }
  render(<Providers><ReportPage /></Providers>);
  return userEvent.setup();
}
const ok = (change: Partial<ReportView> = {}): Reply => ({ body: { ...demo, ...change } });
const region = (name: RegExp) => screen.findByRole("region", { name });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-37 report page", () => {
  it("shows every section", async () => {
    show(ok());
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(demo.narrative.headline);
    expect(screen.getByRole("combobox", { name: /week/i })).toHaveTextContent("Mar 9 – 15, 2026");
    expect(screen.getByText(/8 of 9 devices reported/i)).toBeInTheDocument();
    expect(screen.getByText(/not your whole home/i)).toBeInTheDocument();
    expect(within(await region(/top consumers/i)).getAllByRole("listitem")).toHaveLength(5);
    const spikes = within(await region(/unusual/i));
    expect(spikes.getByText("EV charger")).toBeInTheDocument();
    expect(spikes.getByText(/this week/i)).toBeInTheDocument();
    expect(spikes.getByText(/usual$/i)).toBeInTheDocument();
    expect(within(await region(/runtime/i)).getByText("Heat pump")).toBeInTheDocument();
    expect(within(await region(/data quality/i)).getByText(/possible missing data/i)).toBeInTheDocument();
    expect(within(await region(/this week so far/i)).getByText("EV charger")).toBeInTheDocument();
    expect(await region(/suggested automations/i)).toBeInTheDocument();
  });
  it("labels estimates and partial totals", async () => {
    show(ok({ top: demo.top.map((d, i) => (i === 0 ? { ...d, estimated: true, complete: false } : d)) }));
    const first = within(await region(/top consumers/i)).getAllByRole("listitem")[0];
    expect(first).toHaveTextContent(/estimate/i);
    expect(first).toHaveTextContent(/partial/i);
  });
  it("AC-28 shows costs only with a price", async () => {
    show(ok());
    await screen.findByRole("heading", { level: 1 });
    expect(document.body).not.toHaveTextContent("$");
    cleanup();
    show(ok({ trackedCost: 31.5 }));
    expect(await screen.findByText(/\$31\.50/)).toBeInTheDocument();
  });
  it("loads another week", async () => {
    const user = show(ok(), ok({ week: { start: "2026-03-02", end: "2026-03-08", hours: 167 } }));
    (await screen.findByRole("combobox", { name: /week/i })).focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("option", { name: "Mar 2 – 8, 2026" }));
    await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith("/api/report?week=2026-03-02", expect.anything()));
  });
  it("regenerates, and keeps the report if that fails", async () => {
    const user = show(ok(), ok({ narrative: { ...demo.narrative, headline: "A fresh take" } }), { status: 502, body: { error: { code: "connection", message: "Could not reach the ha-mcp server" } } });
    await user.click(await screen.findByRole("button", { name: /regenerate/i }));
    expect(await screen.findByRole("heading", { name: "A fresh take" })).toBeInTheDocument();
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "POST" });
    await user.click(screen.getByRole("button", { name: /regenerate/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not reach/i);
    expect(screen.getByRole("heading", { name: "A fresh take" })).toBeInTheDocument();
  });
});

describe("AC-36 cost line", () => {
  it("shows tokens and calls used", async () => {
    show(ok({ narrative: { ...demo.narrative, model: "gemini:x", tokens: { input: 1200, output: 340 }, callsToday: 2, maxCallsPerDay: 10 } }));
    expect(await screen.findByText(/1,540 tokens/)).toHaveTextContent(/2 of 10 calls today/i);
  });
  it.each([["no-key", /no API key/i], ["limit", /daily limit/i], ["invalid", /did not pass/i], ["cut-short", /maxOutputTokens/], ["unavailable", /could not be reached/i]] as const)("explains the template: %s", async (reason, text) => {
    show(ok({ narrative: { ...demo.narrative, source: "template", reason } }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});

describe("AC-35 suggestions", () => {
  it("only copy text", async () => {
    const user = show(ok());
    const section = within(await region(/suggested automations/i));
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    await user.click(section.getAllByRole("button", { name: /show yaml/i })[0]!);
    expect(section.getByText(/persistent_notification\.create/)).toBeInTheDocument();
    await user.click(section.getAllByRole("button", { name: /copy yaml/i })[0]!);
    expect(writeText).toHaveBeenCalledWith(demo.narrative.suggestions[0]?.yaml);
    expect(await section.findByText(/copied/i)).toBeInTheDocument();
    expect(section.queryByRole("button", { name: /apply|install|create|add/i })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("AC-38 states", () => {
  it("loading", async () => {
    show("pending");
    expect(await screen.findByRole("status")).toHaveTextContent(/reading/i);
  });
  it("error, with a retry", async () => {
    const user = show({ status: 500, body: { error: { code: "config", message: "HA_MCP_URL is not set." } } }, ok());
    expect(await screen.findByRole("alert")).toHaveTextContent("HA_MCP_URL is not set.");
    await user.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(demo.narrative.headline);
  });
  it("app not running", async () => {
    show("offline");
    expect(await screen.findByRole("alert")).toHaveTextContent(/did not answer/i);
  });
  it("empty", async () => {
    show(ok({ top: [], spikes: [], runtime: [], coverage: { configured: 9, reporting: 0, complete: 0 } }));
    expect(await screen.findByText(/no readings for this week/i)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /top consumers/i })).toBeNull();
  });
  it("partial data", async () => {
    show(ok());
    expect(await screen.findByText("Partial data")).toBeInTheDocument();
    cleanup();
    show(ok({ coverage: { configured: 9, reporting: 9, complete: 9 } }));
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByText("Partial data")).toBeNull();
  });
  it("no spikes: says whether anything could be tested", async () => {
    show(ok({ spikes: [] }));
    expect(await region(/unusual/i)).toHaveTextContent(/nothing unusual/i);
    cleanup();
    show(ok({ spikes: [], devices: demo.devices.map((d) => ({ ...d, usual: null })) }));
    expect(await region(/unusual/i)).toHaveTextContent(/not enough history/i);
  });
  it("labels the dry run", async () => {
    show(ok());
    expect(await screen.findByText(/demo data/i)).toBeInTheDocument();
    cleanup();
    show(ok({ dryRun: false }));
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByText(/demo data/i)).toBeNull();
  });
});

describe("AC-39 themes and focus", () => {
  it("defines both themes and a visible focus ring", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/color-scheme: light dark/);
    expect(css).toMatch(/prefers-color-scheme: dark/);
    expect(css).toMatch(/:focus-visible/);
    expect(css).not.toMatch(/outline:\s*(none|0)/);
  });
});
