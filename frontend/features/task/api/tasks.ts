import { api } from "@/lib/api";
import type { Scope } from "@/features/workspace/hooks/use-workspace-visibility";
import type { Task, TaskProperties, Update } from "@/features/task/lib/task";
import type { WorkspaceTarget } from "@/lib/workspace-item";

type NewTask = TaskProperties & { title: string; visibility: Scope; target_id: string | null; collection_id?: string | null; related?: WorkspaceTarget[] };

export function taskPath(workspaceId: string) {
  return "/workspaces/" + workspaceId + "/tasks";
}

export function listTasks(workspaceId: string, signal: AbortSignal) {
  return api<Task[]>(taskPath(workspaceId), { signal, cache: "no-store" });
}

export function createTask(workspaceId: string, body: NewTask) {
  return api(taskPath(workspaceId), { method: "POST", body: JSON.stringify(body) });
}

export function updateTask(workspaceId: string, { id, patch }: Update) {
  return api(taskPath(workspaceId) + "/" + id, { method: "PATCH", body: JSON.stringify(patch) });
}
