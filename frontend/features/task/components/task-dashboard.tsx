import { useId } from "react";
import { ChevronRight, ListTodo } from "lucide-react";
import { EmptyList } from "@/components/shared/list-state";
import { TaskState } from "@/features/task/components/task-properties";
import { TaskCompletion } from "@/features/task/components/task-completion";
import { workspaceHref } from "@/lib/workspace-item";
import { shift, todayISO } from "@/features/task/components/task-calendar";
import { priorities, taskStatuses } from "@/features/task/lib/task";
import type { Task } from "@/features/task/lib/task";

function CountGroup({ title, rows }: { title: string; rows: [string, number][] }) {
  const total = rows.reduce((sum, [, value]) => sum + value, 0);
  return <section aria-label={title} className="min-w-0">
    <h5 className="pb-2 text-st11 font-medium text-muted-foreground">{title}</h5>
    <dl>
      {rows.map(([label, count]) => <div key={label} className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-2 py-2 text-t7 @xl:gap-4">
        <dt className="contents">
          <span className="text-body">{label}</span>
          <span aria-hidden className="h-1 rounded bg-muted">
            <span className="block h-full rounded bg-muted-foreground" style={{ width: (total ? count * 100 / total : 0) + "%" }} />
          </span>
        </dt>
        <dd className="text-right font-semibold tabular-nums">{count}건</dd>
      </div>)}
    </dl>
  </section>;
}

export default function TaskDashboard({ tasks, workspaceId }: { tasks: Task[]; workspaceId: string }) {
  const metadataId = useId();
  const today = todayISO();
  const weekEnd = shift(today, 7);
  const status = { open: 0, in_progress: 0, done: 0 };
  const priority = { low: 0, normal: 0, high: 0 };
  let overdue = 0, dueToday = 0, upcoming = 0, undated = 0;
  for (const task of tasks) {
    status[task.status]++;
    priority[task.priority]++;
    if (!task.start_date && !task.due_date) undated++;
    if (task.done || !task.due_date) continue;
    if (task.due_date < today) overdue++;
    else if (task.due_date === today) dueToday++;
    else if (task.due_date <= weekEnd) upcoming++;
  }
  const schedule = [
    { label: "마감 지남", count: overdue, tone: overdue ? "text-destructive" : "" },
    { label: "오늘 마감", count: dueToday, tone: dueToday ? "text-accent-foreground" : "" },
    { label: "7일 안에 마감", count: upcoming, tone: "" },
    { label: "날짜 미정", count: undated, tone: "" },
  ];
  const ordered = [...tasks].sort((a, b) => Number(a.done) - Number(b.done)
    || Number(!a.due_date) - Number(!b.due_date)
    || (a.due_date ?? "").localeCompare(b.due_date ?? "")
    || a.title.localeCompare(b.title, "ko")
    || a.id.localeCompare(b.id));

  return <section aria-label="할 일 대시보드" className="grid min-w-0 gap-5 @xl:gap-6">
    <h3 className="sr-only">할 일 대시보드</h3>
    <div className="grid min-w-0 items-start gap-6 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @3xl:gap-8">
      <section aria-label="완료 현황" className="grid min-w-0 gap-2 border-t pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="text-t6 font-semibold">완료 현황</h4>
          <span className="text-t7 text-muted-foreground">현재 목록 기준</span>
        </div>
        <TaskCompletion total={tasks.length} completed={status.done} />
        <p role="status" className="text-center text-st11 text-body tabular-nums">전체 {tasks.length}건 · 완료 {status.done}건 · 남은 할 일 {tasks.length - status.done}건</p>
      </section>
      <section aria-label="일정별" className="grid min-w-0 gap-2 border-t border-border pt-4">
        <h4 className="text-t6 font-semibold">마감 일정</h4>
        <dl className="divide-y">
          {schedule.map(({ label, count, tone }) => (
            <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2 py-2">
              <dt className="break-keep text-st11 text-body">{label}</dt>
              <dd className={"text-t6 font-semibold tabular-nums " + tone}>{count}건</dd>
            </div>
          ))}
        </dl>
        <p className="text-t7 text-muted-foreground">마감 건수는 미완료 기준이에요.</p>
      </section>
    </div>
    <section aria-label="할 일 분포" className="grid min-w-0 gap-3 border-t pt-4">
      <h4 className="text-t6 font-semibold">할 일 분포</h4>
      <div className="grid min-w-0 grid-cols-2 gap-4 @xl:gap-6">
        <CountGroup title="상태별" rows={(Object.keys(status) as (keyof typeof status)[])
          .map(key => [taskStatuses[key], status[key]])} />
        <CountGroup title="우선순위별" rows={(["high", "normal", "low"] as const)
          .map(key => [priorities[key], priority[key]])} />
      </div>
    </section>
    <div className="grid min-w-0 gap-2 border-t pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-t6 font-semibold">먼저 확인할 할 일</h4>
        <span className="text-t7 text-muted-foreground">미완료 우선 · 마감일순</span>
      </div>
      {ordered.length ? <ul aria-label="할 일 우선 확인 목록" className="m-0 min-w-0 list-none divide-y p-0">
        {ordered.map((task, index) => {
          const late = !task.done && !!task.due_date && task.due_date < today;
          const due = !task.done && task.due_date === today;
          const details = metadataId + "-" + index;
          return <li key={task.id}>
            <a href={workspaceHref(workspaceId, { kind: "task", id: task.id })} aria-label={task.title} aria-describedby={details}
              className="group flex min-w-0 items-center gap-3 rounded-md px-2 py-3 hover:bg-muted/60 focus-visible:bg-muted/60">
              <div className="grid min-w-0 flex-1 gap-1.5">
                <span className="min-w-0 text-t6 font-semibold [overflow-wrap:anywhere] break-keep group-hover:text-accent-foreground">{task.title}</span>
                <div id={details} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-t7 text-body tabular-nums">
                  <TaskState status={task.status} />
                  {late ? <span className="font-medium text-destructive">마감 지남</span> : due ? <span className="font-medium text-foreground">오늘 마감</span> : null}
                  <span>우선순위 {priorities[task.priority]}</span>
                  {task.due_date ? <span>마감 <time dateTime={task.due_date}>{task.due_date}</time></span>
                    : task.start_date ? <span>시작 <time dateTime={task.start_date}>{task.start_date}</time> · 마감일 미정</span>
                      : <span>날짜 미정</span>}
                </div>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </a>
          </li>;
        })}
      </ul> : <EmptyList icon={ListTodo} message="표시할 할 일이 없어요." />}
    </div>
  </section>;
}
