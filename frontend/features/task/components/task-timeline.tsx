import { CalendarRange } from "lucide-react";
import { EmptyList } from "@/components/shared/list-state";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { workspaceHref } from "@/lib/workspace-item";
import { shift, TaskMonth } from "@/features/task/components/task-calendar";
import type { Task } from "@/features/task/lib/task";
import { TaskState } from "@/features/task/components/task-properties";

const ticks = [8, 15, 22];
const lane = "grid min-w-0 gap-2 px-2 @3xl:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)] @3xl:items-center @3xl:gap-5 @3xl:px-4";

function dayBoundary(day: number, days: number) {
  return (day - 1) * 100 / days;
}

function ScheduleTrack({ task, from, through, days, clippedStart, clippedEnd }: {
  task: Task;
  from: number;
  through: number;
  days: number;
  clippedStart: boolean;
  clippedEnd: boolean;
}) {
  const tone = task.done ? "bg-body" : task.status === "in_progress" ? "bg-primary" : "bg-muted-foreground";
  return <div aria-hidden="true" className="relative h-6 min-w-0 bg-muted/60">
    {ticks.map(day => <span key={day} className="absolute inset-y-0 border-s border-border"
      style={{ insetInlineStart: dayBoundary(day, days) + "%" }} />)}
    {from === through && !clippedStart && !clippedEnd
      ? <span data-timeline-marker="day" className={"absolute top-1/2 size-2 -translate-y-1/2 rounded-full ring-2 ring-card " + tone}
        style={{ insetInlineStart: "calc(" + dayBoundary(from + 0.5, days) + "% - 4px)" }} />
      : <span data-timeline-marker="range" className={"absolute inset-y-2 rounded-sm " + tone
        + (clippedStart ? " rounded-s-none" : "") + (clippedEnd ? " rounded-e-none" : "")}
        style={{ insetInlineStart: dayBoundary(from, days) + "%", insetInlineEnd: (100 - dayBoundary(through + 1, days)) + "%" }} />}
  </div>;
}

export default function TaskTimeline({ tasks, selected, select, workspaceId }: {
  tasks: Task[];
  selected: string;
  select: (day: string) => void;
  workspaceId: string;
}) {
  const month = selected.slice(0, 7);
  const first = month + "-01";
  const last = shift(first, -1, 1);
  const days = Number(last.slice(-2));
  const scheduled = tasks.flatMap(task => {
    const start = task.start_date ?? task.due_date;
    const end = task.due_date ?? task.start_date;
    if (!start || !end || start > end || start > last || end < first) return [];
    const clippedStart = start < first;
    const clippedEnd = end > last;
    return [{ task, from: clippedStart ? 1 : Number(start.slice(-2)),
      through: clippedEnd ? days : Number(end.slice(-2)), clippedStart, clippedEnd }];
  });
  const undated = tasks.filter(task => !task.start_date && !task.due_date);
  const link = (task: Task) => <a className="min-w-0 font-semibold text-foreground underline-offset-4 break-keep [overflow-wrap:anywhere] hover:text-accent-foreground hover:underline"
    href={workspaceHref(workspaceId, { kind: "task", id: task.id })}>{task.title}</a>;

  return <section aria-label="할 일 타임라인" className="@container grid min-w-0 gap-4">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <TaskMonth month={month} select={select} />
      <p aria-live="polite" className="text-t7 tabular-nums text-muted-foreground">이달 일정{" "}
        <span className="font-semibold text-foreground">{scheduled.length}건</span></p>
    </div>
    {scheduled.length ? <div className="min-w-0 overflow-hidden border-y border-border">
      <div aria-hidden="true" className={lane + " border-b bg-muted/60 py-2 text-t7 font-medium tabular-nums text-body"}>
        <span className="hidden @3xl:block">할 일</span>
        <div className="relative h-6">
          <span className="absolute start-0 top-0">1일</span>
          {ticks.map(day => <span key={day} className="absolute top-0 border-s border-border ps-1 leading-5"
            style={{ insetInlineStart: dayBoundary(day, days) + "%" }}>{day}</span>)}
          <span className="absolute end-0 top-0">{days}일</span>
        </div>
      </div>
      <ul aria-label="이 달의 일정" className="m-0 min-w-0 list-none divide-y p-0">
        {scheduled.map(({ task, ...track }) => <li key={task.id} className={lane + " py-3 hover:bg-muted/40 focus-within:bg-muted/40"}>
          <div className="grid min-w-0 gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-t6">
              {link(task)}
              <span className="text-t7"><TaskState status={task.status} /></span>
            </div>
            <span className="flex flex-wrap gap-x-3 text-t7 tabular-nums text-body">
              {task.start_date && <span>시작 <time dateTime={task.start_date}>{task.start_date}</time></span>}
              {task.due_date && <span>마감 <time dateTime={task.due_date}>{task.due_date}</time></span>}
            </span>
          </div>
          <ScheduleTrack task={task} days={days} {...track} />
        </li>)}
      </ul>
    </div> : <EmptyList icon={CalendarRange} message="이 달에 표시할 일정이 없어요." />}
    <section aria-label="날짜 미정" className="grid min-w-0 gap-2 border-t pt-4">
      <h3 className="flex items-center gap-2 text-t6 font-semibold">
        날짜 미정 <span className="text-t7 font-medium tabular-nums text-body">{undated.length}건</span>
      </h3>
      {undated.length ? <ul className="m-0 grid list-none divide-y border-t p-0">{undated.map(task =>
        <li key={task.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2 text-t7">
          {link(task)}
          <span className="text-t7"><TaskState status={task.status} /></span>
        </li>)}</ul> : <Empty className="min-h-24 p-4">
        <EmptyDescription role="status">날짜가 정해지지 않은 할 일이 없어요.</EmptyDescription>
      </Empty>}
    </section>
  </section>;
}
