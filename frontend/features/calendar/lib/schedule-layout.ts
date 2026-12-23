export type ScheduleEntry = {
  id: string;
  title: string;
  start: string;
  end: string;
  tone: "task" | "active" | "done" | "journal" | "issue" | "goal";
};

type ScheduleDay = {
  count: number;
  hidden: number;
  bars: { entry: ScheduleEntry; lane: number; span: number; continuesBefore: boolean; continuesAfter: boolean }[];
};

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;

function utcDay(iso: string) {
  const date = iso.length > 10 ? "+" + iso.padStart(12, "0") : iso;
  return Date.parse(date + "T00:00:00Z") / DAY_MS;
}

function dateKey(day: number) {
  const iso = new Date(day * DAY_MS).toISOString().split("T")[0];
  // A trailing cell can cross the supported year range into year 10000.
  return iso.startsWith("+") ? String(Number(iso.slice(1, 7))) + iso.slice(7) : iso;
}

/** Place the longest visible spans first. Overflow is counted per day, not per week. */
export function layoutWeek(start: string, entries: readonly ScheduleEntry[], limit: number): Record<string, ScheduleDay> {
  const first = utcDay(start);
  const days: ScheduleDay[] = Array.from({ length: WEEK_DAYS }, () => ({ count: 0, hidden: 0, bars: [] }));
  const lanes = Array.from({ length: limit }, () => Array<boolean>(WEEK_DAYS).fill(false));
  const spans = entries.flatMap(entry => {
    const from = utcDay(entry.start) - first;
    const to = utcDay(entry.end) - first;
    const left = Math.max(0, from);
    const right = Math.min(WEEK_DAYS - 1, to);
    return left <= right ? [{ entry, from, to, left, right }] : [];
  }).sort((a, b) => (b.right - b.left) - (a.right - a.left));

  for (const { entry, from, to, left, right } of spans) {
    for (let day = left; day <= right; day++) days[day].count++;
    let day = left;
    while (day <= right) {
      let lane = -1;
      let end = day;
      // Keep the segment in one lane for as many consecutive days as possible.
      // If all lanes are occupied today, try again tomorrow.
      for (let i = 0; i < lanes.length; i++) {
        let next = day;
        while (next <= right && !lanes[i][next]) next++;
        if (next > end) {
          lane = i;
          end = next;
        }
        if (end === right + 1) break;
      }
      if (lane < 0) {
        days[day++].hidden++;
        continue;
      }

      lanes[lane].fill(true, day, end);
      days[day].bars.push({ entry, lane, span: end - day, continuesBefore: from < day, continuesAfter: to >= end });
      day = end;
    }
  }

  return Object.fromEntries(days.map((day, i) => [dateKey(first + i), day]));
}
