import type { WorkspaceTarget } from "@/lib/workspace-item";

export type WorkRef = WorkspaceTarget & { title?: string | null; collection_id?: string | null; completed_at?: string | null };
export type CreateRelated = (kind: "task" | "issue" | "summary", source: WorkRef) => void;

export function workRef({ kind, id }: WorkRef): WorkspaceTarget {
  return { kind, id };
}
