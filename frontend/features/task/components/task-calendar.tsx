import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ScheduleToolbar } from "@/features/calendar/components/schedule-toolbar";
import { ScheduleGrid } from "@/features/calendar/components/schedule-grid";
import type { ScheduleEntry } from "@/features/calendar/lib/schedule-layout";
import { dayLabel, type ScheduleMode } from "@/features/calendar/lib/schedule-date";
import type { Task, TaskProperties } from "@/features/task/lib/task";

export { shift, todayISO } from "@/features/calendar/lib/schedule-date";

export function scheduledOn(task: TaskProperties, day: string | null) {
  const first = task.start_date ?? task.due_date;
  const last = task.due_date ?? task.start_date;
  if (!day) return !first;
  return !!first && !!last && first <= day && day <= last;
}

export function TaskMonth({ month, select }: { month: string; select: (date: string) => void }) {
  return <ScheduleToolbar day={month + "-01"} select={select} />;
}

export default function TaskCalendar({ tasks, selected, undated, select, create, children }: {
  tasks: Task[];
  selected: string;
  undated: boolean;
  select: (date: string, undated?: boolean) => void;
  create?: (day: string) => void;
  children: ReactNode;
}) {
  const [mode, setMode] = useState<ScheduleMode>("month");
  const entries: ScheduleEntry[] = [];
  for (const task of tasks) {
    const start = task.start_date ?? task.due_date;
    if (start) entries.push({
      id: task.id, title: task.title, start, end: task.due_date ?? start,
      tone: task.done ? "done" : task.status === "in_progress" ? "active" : "task",
    });
  }
  const unscheduled = tasks.length - entries.length;
  function changeMode(next: ScheduleMode) {
    if (undated) select(selected);
    setMode(next);
  }
  return <section aria-label="할 일 캘린더" className="@container grid min-w-0 gap-3">
    <ScheduleToolbar day={selected} select={select} mode={mode} onMode={changeMode}>
      {(unscheduled > 0 || undated) && <Button type="button" size="sm" variant={undated ? "secondary" : "ghost"}
        aria-pressed={undated} onClick={() => select(selected, !undated)}>날짜 미정 {unscheduled}건</Button>}
    </ScheduleToolbar>
    {!undated && <ScheduleGrid entries={entries} mode={mode} day={selected} select={select}
      create={create && { label: "할 일 작성", run: day => { select(day); create(day); } }}
      openDay={day => { select(day); setMode("day"); }} />}
    {(undated || mode !== "agenda") && <section aria-label="선택한 날짜 할 일" className="grid min-w-0 gap-2 border-t border-line pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 aria-live="polite" className="text-t6 font-semibold tabular-nums">
          {undated ? "날짜 미정" : <time dateTime={selected}>{dayLabel(selected)}</time>} 할 일
          <span className="ml-2 text-t7 font-medium text-muted-foreground">{undated ? unscheduled : tasks.filter(task => scheduledOn(task, selected)).length}건</span>
        </h3>
        {!undated && create && <Button type="button" variant="outline" aria-label="선택한 날짜에 할 일 작성" onClick={() => create(selected)}>할 일 추가</Button>}
      </div>
      <div className="@container min-w-0">{children}</div>
    </section>}
  </section>;
}
