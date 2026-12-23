import type { Scope } from "@/features/workspace/hooks/use-workspace-visibility";
import type { WorkRef } from "@/features/workspace/lib/work-relations";
import type { WorkspaceTarget } from "@/lib/workspace-item";

export const taskStatuses = { open: "미시작", in_progress: "진행 중", done: "완료" };
export const priorities = { low: "낮음", normal: "보통", high: "높음" };

export type TaskProperties = {
  status: keyof typeof taskStatuses;
  priority: keyof typeof priorities;
  start_date: string | null;
  due_date: string | null;
};

export const defaults: TaskProperties = { status: "open", priority: "normal", start_date: null, due_date: null };

export function invalidRange({ start_date, due_date }: TaskProperties) {
  return !!start_date && !!due_date && start_date > due_date;
}

export type Task = TaskProperties & {
  id: string; title: string; done: boolean; mine: boolean; visibility: Scope;
  collection_id?: string | null; activity_at?: string; completed_at?: string | null; links?: WorkRef[];
};
export type Update = { id: string; patch: Partial<TaskProperties & { collection_id: string | null; related: WorkspaceTarget[] }> | { done: boolean } };
