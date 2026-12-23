import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export const scopes = {
  private: "나만", user: "지정 사용자", team: "팀", project: "프로젝트", organization: "조직 전체",
};
export type Scope = keyof typeof scopes;
type Target = { id?: string; user_id?: string; user_ids?: string[]; name: string; role?: string };

export function useWorkspaceVisibility(base: string, personal: boolean, userId: string) {
  const [scope, setScope] = useState<Scope>("private");
  const [target, setTarget] = useState("");
  const lookup = scope === "user" ? "/members" : scope === "team" ? "/teams" : scope === "project" ? "/projects" : "";
  const choices = useQuery({
    queryKey: [base + lookup], enabled: !personal && !!lookup,
    queryFn: ({ signal }) => api<Target[]>(base + lookup, { signal, cache: "no-store" }),
  });
  const options = choices.isError ? [] : (choices.data ?? []).filter((value) =>
    scope === "user" ? value.user_id !== userId && value.role !== "guest" : value.user_ids?.includes(userId));
  function selectScope(value: Scope) {
    setScope(value);
    setTarget("");
  }
  return {
    scope, target, selectScope, setTarget, lookup, choices, options, personal,
    canSubmit: personal || !lookup || options.some((item) => (item.id ?? item.user_id) === target),
    reset: () => selectScope("private"),
  };
}
