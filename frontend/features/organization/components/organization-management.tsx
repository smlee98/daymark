import { useRef, useState } from "react";
import { UsersRound } from "lucide-react";
import { EmptyList } from "@/components/shared/list-state";
import { Item, ItemActions, ItemContent, ItemGroup } from "@/components/ui/item";
import { Badge } from "@/components/ui/badge";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useAction } from "@/features/organization/hooks/use-management";
import { useSpaceList } from "@/hooks/use-space-list";
import { roleNames, type Member } from "@/features/organization/types";
import { Feedback, Resource, Section } from "@/features/organization/components/management-forms";
import { OrganizationAudit } from "@/features/organization/components/organization-audit";
import { OrganizationInvitation } from "@/features/organization/components/organization-invitation";
import { WorkspaceGroups } from "@/features/organization/components/workspace-groups";

type Change =
  | { action: "관리자 지정" | "관리자 해제" | "소유권 이전"; member: Member }
  | { action: "조직 탈퇴" };

export function OrganizationManagement({ route, name, role, userId, accessChanged }: {
  route: string; name: string; role: string; userId: string; accessChanged: (left?: boolean) => Promise<void>;
}) {
  const canManage = role === "owner" || role === "admin";
  const guest = role === "guest";
  const members = useSpaceList<Member>(route + "/members", !guest);
  const [change, setChange] = useState<Change>();
  const target = useRef<HTMLButtonElement>(null);
  const { busy, feedback, run, clearFeedback } = useAction();

  function prepare(value: Change, trigger: HTMLButtonElement) {
    target.current = trigger;
    clearFeedback();
    setChange(value);
  }

  function commit(value: Change) {
    void run(async () => {
      if (value.action === "조직 탈퇴") {
        await api(route + "/leave", { method: "POST" });
        await accessChanged(true);
        return;
      }
      const user_id = value.member.user_id;
      if (value.action === "소유권 이전") {
        await api(route + "/ownership", { method: "POST", body: JSON.stringify({ user_id }) });
      } else {
        const role = value.action === "관리자 지정" ? "admin" : "member";
        await api(`${route}/members/${user_id}/role`, { method: "PATCH", body: JSON.stringify({ role }) });
      }
      await accessChanged();
      setChange(undefined);
    }, `${value.action} 작업을 완료했어요.`);
  }

  return (
    <>
      <Section title="구성원" description={guest ? "게스트는 조직 구성원 목록을 볼 수 없어요." : "현재 이 조직에 참여하고 있는 계정이에요."}
        actions={canManage && <OrganizationInvitation route={route} />}>
        {!guest && <Resource query={members}>{(users) => users.length === 0 ? (
          <EmptyList icon={UsersRound} message="표시할 구성원이 없어요." />
        ) : (
          <ItemGroup aria-label="구성원 목록" className="gap-0 wm-item-rows border-b border-line">
            {users.map((member) => (
              <MemberRow key={member.user_id} member={member}
                manage={role === "owner" && ["admin", "member"].includes(member.role) && member.user_id !== userId
                  ? (value, trigger) => prepare({ action: value, member }, trigger) : undefined}
                disabled={!!change}
                remove={canManage && ["member", "guest"].includes(member.role) && member.user_id !== userId ? async () => {
                  await api(`${route}/members/${member.user_id}`, { method: "DELETE" });
                  await accessChanged();
                } : undefined} />
            ))}
          </ItemGroup>
        )}</Resource>}
        {role !== "owner" && (
          <Button type="button" variant="outline" className="justify-self-start" aria-haspopup="dialog" disabled={!!change}
            onClick={(event) => prepare({ action: "조직 탈퇴" }, event.currentTarget)}>조직 탈퇴</Button>
        )}
        {change && (
          <WorkspaceDialog title="조직 관리 변경 확인" close={() => setChange(undefined)} busy={busy} returnTo={target}>
            <div className="grid min-w-0 gap-4">
              <p className="break-all">{name} · {"member" in change
                ? `${change.member.name} (${change.member.user_id})` : userId}</p>
              <p className="text-st11 text-body">{change.action === "조직 탈퇴"
                ? "탈퇴하면 팀·프로젝트와 공유 접근 권한을 잃어요. 작성한 기록은 남지만 나만 보던 기록도 다시 볼 수 없고, 재초대로 돌아와도 이전 권한이 복구되지 않아요."
                : change.action === "소유권 이전"
                  ? "이 계정이 새 소유자가 되고, 나는 일반 구성원으로 바뀌어요. 내가 발급한 미사용 초대 코드는 만료돼요."
                  : change.action === "관리자 지정"
                    ? "이 계정에 조직 관리 권한을 부여할까요?"
                    : "이 계정을 일반 구성원으로 바꿀까요? 관리 권한이 해제되고 이 계정이 발급한 미사용 초대 코드는 만료돼요."}</p>
              <Feedback value={feedback} />
              <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
                <Button data-initial-focus type="button" variant="outline" disabled={busy}
                  onClick={() => setChange(undefined)}>변경 취소</Button>
                <Button type="button" variant={change.action === "조직 탈퇴" ? "destructive" : "default"}
                  disabled={busy} aria-busy={busy} onClick={() => commit(change)}>{change.action} 확인</Button>
              </div>
            </div>
          </WorkspaceDialog>
        )}
        {!change && <Feedback value={feedback} />}
      </Section>
      <WorkspaceGroups route={route} type="teams" canManage={canManage} members={members.data} />
      <WorkspaceGroups route={route} type="projects" canManage={canManage} members={members.data} />
      {canManage && <OrganizationAudit route={route} />}
    </>
  );
}

function MemberRow({ member, remove, manage, disabled }: {
  member: Member; remove?: () => Promise<void>;
  manage?: (action: "관리자 지정" | "관리자 해제" | "소유권 이전", trigger: HTMLButtonElement) => void;
  disabled: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { busy, feedback, run, clearFeedback } = useAction();
  return (
    <Item role="listitem" className="min-w-0 px-0">
      <ItemContent className="min-w-0 basis-full flex-row flex-wrap items-center gap-2 sm:basis-44">
          <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{member.name}</span>
          <Badge variant={member.role === "owner" ? "secondary" : "outline"}>{roleNames[member.role] ?? member.role}</Badge>
      </ItemContent>
      {(manage || remove) && <ItemActions className="min-w-0 flex-wrap">
          {manage && ([member.role === "admin" ? "관리자 해제" : "관리자 지정", "소유권 이전"] as const)
            .map((label) => <Button key={label} type="button" size="sm" variant="ghost" aria-haspopup="dialog" disabled={disabled}
              aria-label={`${member.name} ${label}`} onClick={(event) => manage(label, event.currentTarget)}>{label}</Button>)}
          {remove && <Button ref={trigger} type="button" size="sm" variant="ghost" aria-haspopup="dialog" disabled={disabled}
            onClick={() => { clearFeedback(); setConfirm(true); }} aria-label={`${member.name} 구성원 제외`}>제외</Button>}
      </ItemActions>}
      {confirm && remove && (
        <WorkspaceDialog title="구성원 제외" close={() => setConfirm(false)} busy={busy} returnTo={trigger}>
          <div className="grid min-w-0 gap-4">
            <p className="text-st11 text-body [overflow-wrap:anywhere]">{member.name} ({member.user_id}) 님의 이 조직 접근을 종료할까요?
              재초대해도 기존 팀·프로젝트·공유·작성자 권한은 돌아오지 않아요.</p>
            <Feedback value={feedback} />
            <div className="flex justify-end gap-2 border-t pt-3">
              <Button data-initial-focus type="button" variant="outline" onClick={() => setConfirm(false)} disabled={busy}>취소</Button>
              <Button type="button" variant="destructive" aria-busy={busy} disabled={busy}
                onClick={() => void run(async () => { await remove(); setConfirm(false); }, "구성원을 제외했어요.")}>제외 확인</Button>
            </div>
          </div>
        </WorkspaceDialog>
      )}
      {!confirm && feedback && <div className="min-w-0 basis-full"><Feedback value={feedback} /></div>}
    </Item>
  );
}
