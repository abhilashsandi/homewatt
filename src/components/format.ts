import type { Unit, WeekRange } from "@/lib/report/types";

const number = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en-US");

export const amount = (value: number, unit: Unit) => `${number.format(value)} ${unit === "kwh" ? "kWh" : "h"}`;
export const integer = (value: number) => whole.format(value);
export const money = (value: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);

/** Dates are plain local dates, so format them in UTC to keep the day. */
const day = (date: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(new Date(`${date}T00:00:00Z`));

export function weekLabel({ start, end }: WeekRange) {
  const [y1, m1] = start.split("-");
  const [y2, m2] = end.split("-");
  const from = day(start, { month: "short", day: "numeric", ...(y1 !== y2 && { year: "numeric" }) });
  const to = m1 === m2 ? day(end, { day: "numeric" }) : day(end, { month: "short", day: "numeric" });
  return `${from} – ${to}, ${y2}`;
}

export const dayLabel = (date: string) => day(date, { weekday: "long", month: "short", day: "numeric" });
