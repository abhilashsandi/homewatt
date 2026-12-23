import { Temporal } from "temporal-polyfill";
import type { HomeConfig } from "@/lib/config/schema";

export type WeekStart = HomeConfig["weekStartsOn"];
/** A local calendar week. `start` and `end` are its first and last local dates. */
export type Week = { start: string; end: string; startMs: number; endMs: number };
export type Span = { startMs: number; endMs: number };

/** How many complete weeks back the week picker reaches. */
export const PICKER_WEEKS = 12;

const ISO_DAY: Record<WeekStart, number> = { monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7 };

const plainDate = (ms: number, tz: string) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(tz).toPlainDate();
const midnight = (date: Temporal.PlainDate, tz: string) => date.toZonedDateTime(tz).epochMilliseconds;

export const localDate = (ms: number, tz: string) => plainDate(ms, tz).toString();
export const dateStartMs = (date: string, tz: string) => midnight(Temporal.PlainDate.from(date), tz);
export const nextDateStartMs = (date: string, tz: string) => midnight(Temporal.PlainDate.from(date).add({ days: 1 }), tz);

function weekFrom(start: Temporal.PlainDate, tz: string): Week {
  const next = start.add({ days: 7 });
  return { start: start.toString(), end: next.subtract({ days: 1 }).toString(), startMs: midnight(start, tz), endMs: midnight(next, tz) };
}

export function weekOf(ms: number, tz: string, weekStartsOn: WeekStart): Week {
  const day = plainDate(ms, tz);
  return weekFrom(day.subtract({ days: (day.dayOfWeek - ISO_DAY[weekStartsOn] + 7) % 7 }), tz);
}

export const currentWeek = weekOf;

/** The `count` weeks before `week`, newest first. */
export function previousWeeks(week: Week, count: number, tz: string): Week[] {
  const start = Temporal.PlainDate.from(week.start);
  return Array.from({ length: count }, (_, i) => weekFrom(start.subtract({ days: 7 * (i + 1) }), tz));
}

export function lastCompleteWeek(now: number, tz: string, weekStartsOn: WeekStart): Week {
  const current = currentWeek(now, tz, weekStartsOn);
  return weekOf(current.startMs - 1, tz, weekStartsOn);
}

export function pickableWeeks(now: number, tz: string, weekStartsOn: WeekStart): Week[] {
  return previousWeeks(currentWeek(now, tz, weekStartsOn), PICKER_WEEKS, tz);
}

/** The requested complete week, the last complete one by default, or null if it cannot be picked. */
export function resolveWeek(start: string | undefined, now: number, tz: string, weekStartsOn: WeekStart): Week | null {
  const weeks = pickableWeeks(now, tz, weekStartsOn);
  return (start === undefined ? weeks[0] : weeks.find((w) => w.start === start)) ?? null;
}

export function splitLocalDays(startMs: number, endMs: number, tz: string): Span[] {
  const days: Span[] = [];
  for (let from = startMs; from < endMs; ) {
    const to = Math.min(nextDateStartMs(localDate(from, tz), tz), endMs);
    days.push({ startMs: from, endMs: to });
    from = to;
  }
  return days;
}
