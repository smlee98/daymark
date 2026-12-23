import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { ChevronRight, Folders, UsersRound } from "lucide-react";
import { EmptyList } from "@/components/shared/list-state";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup } from "@/components/ui/item";
import { api } from "@/lib/api";
import { useAction } from "@/features/organization/hooks/use-management";
import { useSpaceList } from "@/hooks/use-space-list";
import { projectStatuses, type Project, type Member } from "@/features/organization/types";
import { EntryForm, Feedback, Resource, Section } from "@/features/organization/components/management-forms";

type Group = Pick<Project, "id" | "name" | "user_ids"> & Partial<Pick<Project, "status" | "due_date">>;

export function WorkspaceGroups({ route, type, canManage, members, projectLink }: {
  projectLink?: (id: string) => { href: string; onClick: React.MouseEventHandler<HTMLAnchorElement> };
  route: string; type: "teams" | "projects"; canManage: boolean; members?: Member[];
}) {
  const title = type === "teams" ? "팀" : "프로젝트";
  const path = `${route}/${type}`;
  const groups = useSpaceList<Group>(path);

  const [filter, setFilter] = useState<"all" | Project["status"]>("all");
  const create = canManage && groups.isSuccess && (
    <EntryForm dialogTitle={title + " 만들기"} id={type + "-name"} label={title + " 이름"} button="만들기" maxLength={100}
      success={title + (type === "teams" ? "을" : "를") + " 만들었어요."}
      submit={async (name) => {
        await api(path, { method: "POST", body: JSON.stringify({ name }) });
        setFilter("all");
        await groups.refetch();
      }} />
  );

  const list = <Resource query={groups}>{(items) => {
    const visible = projectLink && filter !== "all" ? items.filter(item => item.status === filter) : items;
    if (!visible.length) return <EmptyList icon={type === "teams" ? UsersRound : Folders}
      message={filter !== "all" ? "선택한 상태의 프로젝트가 없어요." : type === "teams" ? "아직 만든 팀이 없어요." : "아직 만든 프로젝트가 없어요."} />;
    return (
      <ItemGroup aria-label={title + " 목록"} className="gap-0 wm-item-rows border-y border-line">
        {visible.map((group) => {
          const roster = members?.filter(member => group.user_ids.includes(member.user_id));
          return (
            <Item key={group.id} role="listitem" className="min-w-0 gap-2 px-0 py-2">
              {projectLink ? <a {...projectLink(group.id)} aria-label={group.name}
                className="flex min-h-11 min-w-0 basis-full items-center gap-3 rounded-md px-2 py-2 hover:bg-muted focus-visible:outline-ring sm:flex-1">
                <span className="grid min-w-0 flex-1 gap-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline sm:gap-4">
                  <span role="heading" aria-level={3} className="break-keep text-st10 font-semibold [overflow-wrap:anywhere]">{group.name}</span>
                  <span className="flex flex-wrap gap-x-2 gap-y-1 text-t7 text-body">
                    {group.status && <span>{projectStatuses[group.status]}</span>}
                    {group.due_date && <span>마감 <time dateTime={group.due_date}>{group.due_date}</time></span>}
                    {roster && <span>구성원 {roster.length}명</span>}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </a> : <ItemContent className="min-w-0 basis-full sm:basis-44">
                <h3 className="text-st10 font-semibold [overflow-wrap:anywhere]">{group.name}</h3>
                {roster && <ItemDescription className="line-clamp-none [overflow-wrap:anywhere]">참여자: {
                  roster.map(member => member.name).join(", ") || "아직 없어요"
                }</ItemDescription>}
              </ItemContent>}
              {canManage && members && (
                <AddMember group={group} path={path} users={members.filter((member) => !group.user_ids.includes(member.user_id))}
                  refresh={async () => { await groups.refetch(); }} />
              )}
            </Item>
          );
        })}
      </ItemGroup>
    );
  }}</Resource>;

  if (!projectLink) return <Section title={title} description={type === "teams" ? "조직의 구성원을 팀으로 묶어 관리해요." : "이 공간의 프로젝트를 관리해요."} actions={create}>
    {list}
  </Section>;

  return <section aria-label="프로젝트 목록" className="grid min-w-0 gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      {groups.isSuccess && !!groups.data.length && <div className="flex min-w-0 items-center gap-2">
        <FieldSelect aria-label="프로젝트 상태 필터" className="h-11 min-w-28" value={filter} onValueChange={value => setFilter(value as typeof filter)}>
          <Choice value="all">전체 상태</Choice>
          {Object.entries(projectStatuses).map(([status, label]) => <Choice value={status} key={status}>{label}</Choice>)}
        </FieldSelect>
        <span className="shrink-0 text-st11 tabular-nums text-body" role="status">
          {filter === "all" ? groups.data.length : groups.data.filter(project => project.status === filter).length}개
        </span>
      </div>}
      {create}
    </div>
    {list}
  </section>;
}

export function AddMember({ group, path, users, refresh }: { group: Group; path: string; users: Member[]; refresh: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [user, setUser] = useState("");
  const { busy, feedback, run, clearFeedback } = useAction();
  const id = `${path.endsWith("/teams") ? "team" : "project"}-${group.id}-member`;
  const canAdd = users.some((member) => member.user_id === user);
  if (!open && !users.length) return null;

  function close() {
    setUser("");
    setOpen(false);
  }

  return <>
    <ItemActions>
      <Button type="button" variant="outline" size="sm" aria-haspopup="dialog"
        aria-label={group.name + " 구성원 추가"} onClick={() => { clearFeedback(); setOpen(true); }}>구성원 추가</Button>
    </ItemActions>
    {open && <WorkspaceDialog title="구성원 추가" close={close} busy={busy}>
      <form className="grid min-w-0 gap-3" aria-busy={busy} onSubmit={event => {
        event.preventDefault();
        if (!canAdd) return;
        void run(async () => {
          await api(`${path}/${group.id}/members/${user}`, { method: "PUT" });
          close();
          await refresh();
        }, "구성원을 추가했어요.");
      }}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={id}>{group.name}에 추가할 구성원</FieldLabel>
            <FieldSelect placeholder="선택해 주세요" id={id} required disabled={busy} value={canAdd ? user : ""}
              data-initial-focus onValueChange={setUser}>
              {users.map(member => <Choice value={member.user_id} key={member.user_id}>{member.name}</Choice>)}
            </FieldSelect>
          </Field>
        </FieldGroup>
        <Feedback value={feedback} />
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button variant="outline" type="button" disabled={busy} onClick={close}>취소</Button>
          <Button type="submit" disabled={busy || !canAdd} aria-busy={busy}>추가</Button>
        </div>
      </form>
    </WorkspaceDialog>}
  </>;
}
