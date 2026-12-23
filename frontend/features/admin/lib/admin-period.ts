export const periods = { daily: "일별", weekly: "주별", monthly: "월별" };
export type Period = keyof typeof periods;

export function adminPeriod(params: { get(name: string): string | null }) {
  const value = params.get("period");
  const period: Period = value === "weekly" || value === "monthly" ? value : "daily";
  const date = params.get("date") ?? "";
  const parsed = new Date(date + "T00:00:00Z");
  if (/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) && Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date)) {
    return { period, date };
  }
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return { period, date: local.toISOString().slice(0, 10) };
}
