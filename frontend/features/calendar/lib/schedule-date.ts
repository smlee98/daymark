import { fmtDateTime } from "@/lib/date/format-date-time";

export type ScheduleMode = "month" | "week" | "day" | "agenda";
export const firstDay = "0001-01-01";
export const lastDay = "9999-12-31";

export function todayISO() {
  return fmtDateTime(new Date().toISOString()).slice(0, 10);
}

// Calendar keys are dates, not instants. Only DayPicker uses a local Date.
export function localDate(day: string) {
  return new Date(day + "T12:00:00");
}

export function dateKey(date: Date) {
  return [String(date.getFullYear()).padStart(4, "0"), String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")].join("-");
}

export function shift(day: string, days: number, months = 0) {
  const date = new Date(day + "T00:00:00Z");
  if (months) date.setUTCMonth(date.getUTCMonth() + months, 1);
  date.setUTCDate(date.getUTCDate() + days);
  if (date.getUTCFullYear() < 1) return firstDay;
  if (date.getUTCFullYear() > 9999) return lastDay;
  return date.toISOString().slice(0, 10);
}

export function monday(day: string) {
  return shift(day, -((localDate(day).getDay() + 6) % 7));
}

export function dayLabel(day: string) {
  const date = localDate(day);
  return (date.getMonth() + 1) + "월 " + date.getDate() + "일 (" + "일월화수목금토"[date.getDay()] + ")";
}
