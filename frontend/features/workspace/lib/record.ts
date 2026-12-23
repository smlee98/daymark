import type { Scope } from "@/features/workspace/hooks/use-workspace-visibility";
import type { WorkRef } from "@/features/workspace/lib/work-relations";

export const kinds = { summary: "업무 기록", issue: "이슈", goal: "목표" } as const;
export const workKinds = { ...kinds, task: "할 일" } as const;
export type Kind = keyof typeof kinds;
export type RecordRef = { kind: Kind; id: string; title: string | null };

export type History = {
  comments: { id: string; author_id: string; author_name?: string | null; body: string; created_at: string }[];
  favorite: boolean;
  notifications: { id: string; title: string; body: string | null; read: boolean; created_at: string }[];
  recipient_name?: string | null;
};
export type RecordItem = RecordRef & {
  body: string | null; date: string | null; status: string; visibility: Scope; mine: boolean; legacy: boolean;
  links?: WorkRef[];
  collection_id?: string | null;
  activity_at?: string; completed_at?: string | null;
  history?: History;
  can_complete?: boolean;
  resolution?: string | null;
  recipients?: { user_id: string; name: string }[];
};

export function recordKey(item: Pick<WorkRef, "kind" | "id">) {
  return item.kind + ":" + item.id;
}
