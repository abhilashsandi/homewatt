import { describe, expect, it } from "vitest";
import { currentWeek, lastCompleteWeek, localDate, previousWeeks, resolveWeek, splitLocalDays, weekOf } from "@/lib/time/weeks";

const NY = "America/New_York";
const at = (iso: string) => Date.parse(iso);

describe("AC-22 local calendar weeks", () => {
  it.each([
    ["America/New_York", "2026-03-04", 167],
    ["America/New_York", "2026-10-28", 169],
    ["Europe/Berlin", "2026-03-25", 167],
    ["Europe/Berlin", "2026-10-22", 169],
    ["America/New_York", "2026-06-10", 168],
    ["Asia/Kolkata", "2026-03-25", 168],
  ])("%s week of %s has %i hours", (tz, day, hours) => {
    const week = weekOf(at(`${day}T12:00:00Z`), tz, "monday");
    expect((week.endMs - week.startMs) / 3_600_000).toBe(hours);
  });

  it("starts at local midnight on the configured weekday", () => {
    // Monday 03:00Z is still Sunday evening in New York.
    const now = at("2026-03-16T03:00:00Z");
    expect(weekOf(now, NY, "monday")).toMatchObject({ start: "2026-03-09", end: "2026-03-15", startMs: at("2026-03-09T04:00:00Z") });
    expect(weekOf(now, NY, "sunday")).toMatchObject({ start: "2026-03-15", end: "2026-03-21" });
  });

  it("splits a week into local days that cover it exactly", () => {
    const week = weekOf(at("2026-03-04T12:00:00Z"), NY, "monday");
    const days = splitLocalDays(week.startMs, week.endMs, NY);
    expect(days).toHaveLength(7);
    expect(days.map((d) => (d.endMs - d.startMs) / 3_600_000)).toEqual([24, 24, 24, 24, 24, 24, 23]);
    expect(days[0]?.startMs).toBe(week.startMs);
    expect(days.at(-1)?.endMs).toBe(week.endMs);
    expect(localDate(week.startMs, NY)).toBe("2026-03-02");
  });
});

describe("AC-23 last complete week", () => {
  it("is the week before the current one, even just after midnight", () => {
    const now = at("2026-03-16T04:00:00Z");
    expect(currentWeek(now, NY, "monday").start).toBe("2026-03-16");
    expect(lastCompleteWeek(now, NY, "monday").start).toBe("2026-03-09");
  });
  it("lists earlier weeks, newest first, across a clock change", () => {
    const week = lastCompleteWeek(at("2026-03-18T15:00:00Z"), NY, "monday");
    expect(previousWeeks(week, 4, NY).map((w) => w.start)).toEqual(["2026-03-02", "2026-02-23", "2026-02-16", "2026-02-09"]);
  });
});

describe("AC-24 picking a week", () => {
  const now = at("2026-03-18T15:00:00Z");
  const pick = (start?: string) => resolveWeek(start, now, NY, "monday");
  it("defaults to the last complete week and accepts earlier ones", () => {
    expect(pick()?.start).toBe("2026-03-09");
    expect(pick("2026-02-16")?.start).toBe("2026-02-16");
  });
  it.each(["2026-03-16", "2026-03-10", "2027-01-04", "2020-01-06", "nonsense", "2026-02-30"])("rejects %s", (start) => {
    expect(pick(start)).toBeNull();
  });
});
