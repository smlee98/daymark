import {
  Bell, BookOpen, CalendarDays, ChartColumn, CircleAlert, FolderKanban, GitBranch,
  House, ListChecks, NotebookPen, Settings, Target, UsersRound,
} from "lucide-react";
import { accountTabs, type AccountTab, legacyRecordSelector, legacyRecordTab, returnWorkspace } from "@/lib/workspace-navigation";
import type { WorkspaceTarget } from "@/lib/workspace-item";

export const views = {
  home: ["업무 홈", House],
  tasks: ["할 일", ListChecks],
  journal: ["업무일지", NotebookPen],
  calendar: ["캘린더", CalendarDays],
  journalCalendar: ["캘린더", CalendarDays],
  issues: ["이슈", CircleAlert],
  goals: ["목표", Target],
  projects: ["프로젝트", FolderKanban],
  reports: ["보고서", ChartColumn],
  scm: ["형상관리", GitBranch],
  inbox: ["알림", Bell],
  settings: ["설정", Settings],
  manage: ["조직 관리", UsersRound],
  guide: ["연동 가이드", BookOpen],
} as const;
export type WorkView = keyof typeof views;

export const sources: Partial<Record<WorkView, AccountTab>> = {
  journal: "summaries", calendar: "workspace", issues: "issues", goals: "goals", inbox: "notifications",
};

export function viewHref(space: string | null, view: WorkView = "home") {
  const params = new URLSearchParams();
  if (space) params.set("space", space);
  if (view !== "home") params.set("view", view === "journalCalendar" ? "calendar" : view);
  if (view === "journalCalendar") params.set("mode", "journal");
  return "/workspaces" + (params.size ? "?" + params : "");
}

export type SettingsSection = "space" | "account" | "guide";

export function settingsHref(space: string | null, section: SettingsSection) {
  return viewHref(space, "settings") + (section === "space" ? "" : "&section=" + section);
}

export const projectTabs = {
  overview: "개요", tasks: "할 일", issues: "이슈", journal: "업무일지", goals: "목표", calendar: "캘린더", settings: "설정",
} as const;
export type ProjectTab = keyof typeof projectTabs;
export type ProjectLocation = { id: string; tab: ProjectTab };

export function projectHref(space: string, project: string, tab: ProjectTab = "overview") {
  return viewHref(space, "projects") + "&project=" + encodeURIComponent(project) + (tab === "overview" ? "" : "&tab=" + tab);
}

type Location = {
  project?: ProjectLocation;
  space: string | null; view: WorkView; target?: WorkspaceTarget; invalid?: boolean;
  account?: AccountTab; selector?: string | null; settings?: SettingsSection;
};

export function readLocation(path: string, params: URLSearchParams): Location {
  if (path === "/dashboard") {
    const tab = params.get("tab") as AccountTab | null;
    if (!tab || !Object.hasOwn(accountTabs, tab)) return { space: null, view: "home" };
    return { space: returnWorkspace(params) ?? null, view: accountTabs[tab], account: tab,
      selector: legacyRecordTab(tab) ? legacyRecordSelector(params) : undefined };
  }
  const space = params.get("space");
  const kind = params.get("kind");
  const id = params.get("id");
  if (kind !== null || id !== null) {
    if (space && id && (kind === "task" || kind === "issue" || kind === "goal" || kind === "summary")) {
      return { space, view: "home", target: { kind, id } };
    }
    return { space, view: "home", invalid: true };
  }
  const view = params.get("view") as WorkView | null;
  const project = params.get("project");
  if (view === "projects" && project) {
    const tab = params.get("tab") as ProjectTab | null;
    return { space, view, project: { id: project, tab: tab && Object.hasOwn(projectTabs, tab) ? tab : "overview" } };
  }
  if (view === "calendar" && params.get("mode") === "journal") return { space, view: "journalCalendar" };
  if (view === "settings" || view === "guide") {
    const section = view === "guide" ? "guide" : params.get("section");
    return { space, view: "settings", settings: section === "account" || section === "guide" ? section : "space" };
  }
  if (view === "scm") return { space, view, account: view };
  return { space, view: view && Object.hasOwn(views, view) ? view : "home" };
}
