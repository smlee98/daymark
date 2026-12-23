import { useEffect, useState } from "react";
import { ChevronRight, Plus } from "lucide-react";

import { PanelScroll } from "@/components/layout/page-scroll";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { scheduledOn, shift, todayISO } from "@/features/task/components/task-calendar";
import type { Task } from "@/features/task/lib/task";
import { viewHref } from "@/features/workspace/lib/work-navigation";
import { workspaceHref } from "@/lib/workspace-item";

const weekday = ["월", "화", "수", "목", "금", "토", "일"];
const dateLabel = (day: string) => Number(day.slice(5, 7)) + "월 " + Number(day.slice(8)) + "일";

function useToday() {
  const [today, setToday] = useState(todayISO);
  useEffect(() => {
    function refresh() { setToday(todayISO()); }
    const timer = window.setTimeout(refresh, Date.parse(shift(today, 1) + "T00:00:00+09:00") - Date.now() + 50);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [today]);
  return today;
}

function byDeadline(a: Task, b: Task) {
  return (a.due_date ?? "z").localeCompare(b.due_date ?? "z");
}

export default function TaskAgenda({ tasks, workspaceId, readOnly, busy, toggle, onCreateForDay, personal = true }: {
  onCreateForDay?: (day: string) => void; personal?: boolean;
  tasks: Task[]; workspaceId: string; readOnly: boolean; busy: boolean; toggle: (task: Task) => void;
}) {
  const today = useToday();
  const [selection, select] = useState<{ today: string; day: string }>();
  const day = selection?.today === today ? selection.day : today;
  const monday = shift(today, -((new Date(today).getUTCDay() + 6) % 7));
  const week = weekday.map((label, index) => {
    const date = shift(monday, index);
    return { label, date, scheduled: tasks.filter(task => scheduledOn(task, date)) };
  });
  const selected = week.find(item => item.date === day)!;
  const pending = selected.scheduled.filter(task => !task.done).sort(byDeadline);
  const completed = selected.scheduled.filter(task => task.done);
  const horizon = shift(today, 7);
  // Don't show a task twice. If a different day is selected, keep other deadlines visible.
  const other = tasks.filter(task => !task.done && !scheduledOn(task, day));
  const overdue = other.filter(task => task.due_date && task.due_date < today).sort(byDeadline);
  const upcoming = other.filter(task => task.due_date && task.due_date >= today && task.due_date <= horizon).sort(byDeadline);
  const undated = other.filter(task => !task.start_date && !task.due_date);
  const hasDeadlines = overdue.length + upcoming.length + undated.length > 0;
  function note(task: Task) {
    if (task.done) return null;
    if (task.due_date && task.due_date < today) return <span className="text-destructive">기한 지남</span>;
    if (task.due_date === today) return <span className="text-accent-foreground">오늘 마감</span>;
    if (task.due_date && task.due_date <= horizon) return <time dateTime={task.due_date}>{dateLabel(task.due_date)} 마감</time>;
    return task.status === "in_progress" ? "진행 중" : task.priority === "high" ? "우선순위 높음" : null;
  }
  const href = (task: Task) => workspaceHref(workspaceId, { kind: "task", id: task.id });

  return <div className="wm-agenda grid min-w-0 content-start gap-6">
    <section aria-label="선택한 날짜의 할 일" className="wm-panel grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-t4 font-semibold">{day === today ? "오늘 할 일" : selected.label + "요일 할 일"}</h2>
        <a className="inline-flex min-h-9 items-center gap-1 text-st11 text-body no-underline hover:text-accent-foreground"
          href={viewHref(workspaceId, "tasks")}>할 일 전체<ChevronRight className="size-4" aria-hidden /></a>
      </div>
      <div role="group" aria-label="이번 주 일정" className="grid grid-cols-7 gap-1 rounded-lg border p-1">
        {week.map(({ label, date, scheduled }) => {
          const pending = scheduled.some(task => !task.done);
          return <Button key={date} type="button" variant="ghost" aria-label={dateLabel(date) + " " + label + "요일"}
            aria-pressed={date === day} aria-current={date === today ? "date" : undefined}
            aria-describedby={"schedule-" + date}
            className="h-auto min-w-0 flex-col gap-1 rounded-md px-0 py-1.5 font-medium text-body hover:bg-muted aria-pressed:bg-accent-foreground aria-pressed:text-primary-foreground aria-[current=date]:aria-[pressed=false]:text-accent-foreground"
            onClick={() => select({ today, day: date })}>
            <span className="text-t7">{label}</span>
            <span className="text-t5 font-semibold tabular-nums">{Number(date.slice(8))}</span>
            <span aria-hidden className={"size-1 rounded-full " + (pending ? date === day ? "bg-current" : "bg-primary" : "bg-transparent")} />
            <span className="sr-only" id={"schedule-" + date}>할 일 {scheduled.length}건{pending ? ", 미완료 있음" : ""}</span>
          </Button>;
        })}
      </div>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="min-w-0 text-st11 text-body tabular-nums" aria-live="polite">
          <time dateTime={day}>{dateLabel(day)} {selected.label}요일</time>
          {!!selected.scheduled.length && <span> · <strong className="font-semibold text-foreground">남은 {pending.length}건</strong> · 완료 {completed.length}건</span>}
        </div>
        {!readOnly && day !== today && onCreateForDay && <Button type="button" size="sm" variant="outline" className="min-h-9"
          aria-haspopup="dialog" aria-label="선택한 날에 할 일 추가" onClick={() => onCreateForDay(day)}>
          <Plus aria-hidden />이날 추가
        </Button>}
      </div>
      <PanelScroll key={day}>
        {!selected.scheduled.length ? <Empty className="p-4"><EmptyDescription>이날 예정된 할 일이 없어요.</EmptyDescription></Empty> :
          <ul aria-label="선택한 날의 업무" className="min-w-0 divide-y">
            {[...pending, ...completed].map((task, index) => <li key={task.id} className="min-w-0">
              {task.done && index === pending.length && <p className="pt-2 text-t7 font-medium text-muted-foreground">완료한 일</p>}
              <div className="flex min-h-12 min-w-0 items-center gap-3 py-2">
                <Checkbox className="mx-1 size-5 shrink-0" checked={task.done} disabled={busy || readOnly || !task.mine}
                  data-task-action={"toggle:" + task.id} aria-label={task.title + (task.done ? " 다시 열기" : " 완료")} onCheckedChange={() => toggle(task)} />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <a href={href(task)} className={"break-keep text-st10 font-medium no-underline [overflow-wrap:anywhere] hover:text-accent-foreground " +
                    (task.done ? "text-muted-foreground line-through" : "text-foreground")}>{task.title}</a>
                  {!personal && !task.mine && <span className="text-t7 text-muted-foreground">공유된 일</span>}
                </div>
                <span className="shrink-0 text-t7 text-muted-foreground empty:hidden">{note(task)}</span>
              </div>
            </li>)}
          </ul>}
      </PanelScroll>
    </section>
    {hasDeadlines && <section aria-label="마감 일정" className="wm-panel grid min-w-0 gap-3 border-t pt-4">
      <h2 className="text-t4 font-semibold">마감 일정</h2>
      <PanelScroll>
        {([[overdue, "기한 지남"], [upcoming, "앞으로 7일"], [undated, "날짜 미정"]] as const).map(([rows, label]) => rows.length ? (
          <div key={label} className="grid gap-1">
            <h3 className={"text-t7 font-semibold " + (rows === overdue ? "text-destructive" : "text-body")}>{label} {rows.length}건</h3>
            <ul className="min-w-0 divide-y">
              {rows.map(task => <li key={task.id}>
                <a href={href(task)} className="flex min-h-11 items-center justify-between gap-3 py-2 text-st11 text-foreground no-underline hover:text-accent-foreground">
                  <span className="min-w-0 break-keep [overflow-wrap:anywhere]">{task.title}</span>
                  {task.due_date && <time className="shrink-0 text-t7 tabular-nums text-muted-foreground" dateTime={task.due_date}>{dateLabel(task.due_date)}</time>}
                </a>
              </li>)}
            </ul>
          </div>
        ) : null)}
      </PanelScroll>
    </section>}
  </div>;
}
