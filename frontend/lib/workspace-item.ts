export type WorkspaceTarget = { kind: "task" | "issue" | "goal" | "summary"; id: string };

export function workspaceHref(space: string, target?: WorkspaceTarget) {
  const query = new URLSearchParams({ space });
  if (target) {
    query.set("kind", target.kind);
    query.set("id", target.id);
  }
  return "/workspaces?" + query;
}
