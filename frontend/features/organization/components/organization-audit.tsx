import { History } from "lucide-react";
import { EmptyList } from "@/components/shared/list-state";
import { Item, ItemContent } from "@/components/ui/item";
import { ScrollArea } from "@/components/ui/scroll-area";
import { roleNames, organizationDateFormat } from "@/features/organization/types";
import { useSpaceList } from "@/hooks/use-space-list";
import { Resource, Section } from "@/features/organization/components/management-forms";

type AuditEvent = {
  id: string; action: string; actor_id: string; actor_name: string | null;
  target_id: string | null; target_name: string | null;
  old_role: string | null; new_role: string | null; created_at: string;
};

const auditLabels: Record<string, string> = {
  created: "조직 생성", invited: "초대 코드 발급", reinvited: "재초대 코드 발급",
  joined: "조직 참여", rejoined: "조직 복귀", role_changed: "역할 변경",
  ownership_transferred: "소유권 이전", removed: "구성원 제외", left: "조직 탈퇴",
  report_created: "기본 보고서 생성", report_downloaded: "기본 보고서 내려받기",
  mcp_token_issued: "공간 MCP 토큰 발급", mcp_token_revoked: "공간 MCP 토큰 폐기",
};

export function OrganizationAudit({ route }: { route: string }) {
  const events = useSpaceList<AuditEvent>(route + "/audit");
  return (
    <Section title="조직 관리 이력" description="최근 관리 작업을 최대 100건까지 표시해요.">
      <Resource query={events}>{(entries) =>
        entries.length === 0 ? <EmptyList icon={History} message="관리 이력이 없어요." /> : (
          <ScrollArea className="min-w-0 [&>[data-slot=scroll-area-viewport]]:max-h-80 [&>[data-slot=scroll-area-viewport]>div]:block!">
            <ol aria-label="최근 관리 이력" className="m-0 list-none wm-item-rows border-b border-line p-0">
              {entries.map((event) => (
                <Item asChild key={event.id} role="listitem" className="items-start px-0">
                  <li>
                    <ItemContent className="min-w-0 basis-full [overflow-wrap:anywhere] sm:basis-48">
                      <p className="font-semibold">{auditLabels[event.action] ?? "기타 관리 작업"}</p>
                      <p className="text-st11 text-body">작업자: {event.actor_name || event.actor_id}</p>
                      {event.target_id && event.target_id !== event.actor_id && <p className="text-st11 text-body">대상: {event.target_name || event.target_id}</p>}
                      {(event.old_role || event.new_role) && <p className="text-st11 text-body">
                        역할: {event.old_role ? roleNames[event.old_role] ?? event.old_role : "없음"}
                        {" → "}{event.new_role ? roleNames[event.new_role] ?? event.new_role : "없음"}
                      </p>}
                    </ItemContent>
                    <time className="text-st11 text-muted-foreground" dateTime={event.created_at}>
                      {organizationDateFormat.format(new Date(event.created_at))}
                    </time>
                  </li>
                </Item>
              ))}
            </ol>
          </ScrollArea>
        )}</Resource>
    </Section>
  );
}
