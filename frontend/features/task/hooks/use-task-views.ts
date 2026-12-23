import { useState } from "react";
import { CalendarDays, ChartNoAxesGantt, Columns2, LayoutDashboard, List, Table2 } from "lucide-react";
import { priorities, taskStatuses } from "@/features/task/lib/task";
import type { Task } from "@/features/task/lib/task";

export const views = {
  list: ["목록", List], board: ["칸반", Columns2], calendar: ["캘린더", CalendarDays],
  table: ["테이블", Table2], timeline: ["타임라인", ChartNoAxesGantt], dashboard: ["대시보드", LayoutDashboard],
} as const;
export const columns = {
  title: "업무명", status: "상태", priority: "우선순위",
  start_date: "시작일", due_date: "마감일", visibility: "공개 범위",
};
export const statuses = { all: "모든 상태", pending: "미완료만", ...taskStatuses };
export const priorityOptions = { all: "모든 우선순위", ...priorities };
export type View = keyof typeof views;
export type Filters = { status: keyof typeof statuses; priority: keyof typeof priorityOptions };
export type Sort = { column: keyof typeof columns; descending: boolean };
type Settings = Filters & { sort: Sort | null };
export const initial: Settings = { status: "all", priority: "all", sort: null };

function hasKey<T extends object>(object: T, value: unknown): value is keyof T {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(object, value);
}

function readSettings(key: string): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    return {
      status: hasKey(statuses, saved?.status) ? saved.status : "all",
      priority: hasKey(priorityOptions, saved?.priority) ? saved.priority : "all",
      sort: hasKey(columns, saved?.sort?.column)
        ? { column: saved.sort.column, descending: saved.sort.descending === true } : null,
    };
  } catch { return initial; }
}

function save(key: string, value: string) {
  try { localStorage.setItem(key, value); }
  catch { /* Keep the active page usable when browser storage is blocked. */ }
}

// WorkspaceDetail remounts on account, workspace or role changes. Search terms stay in memory.
export function useTaskViews(key: string) {
  const [view, setView] = useState<View>(() => {
    try {
      const saved = localStorage.getItem(key + ":view");
      return hasKey(views, saved) ? saved : "list";
    } catch { return "list"; }
  });
  const [settings, setSettings] = useState(() => readSettings(key + ":filters"));
  const [search, setSearch] = useState("");
  const term = search.trim().toLocaleLowerCase("ko");
  function change(update: Partial<Settings>) {
    const next = { ...settings, ...update };
    setSettings(next);
    save(key + ":filters", JSON.stringify(next));
  }
  function choose(next: View) {
    setView(next);
    save(key + ":view", next);
  }
  function matches(task: Task) {
    return (settings.priority === "all" || task.priority === settings.priority)
      && (settings.status === "all" || (settings.status === "pending" ? !task.done : settings.status === task.status))
      && (!term || task.title.toLocaleLowerCase("ko").includes(term));
  }
  return { view, choose, settings, change, search, setSearch, matches };
}
