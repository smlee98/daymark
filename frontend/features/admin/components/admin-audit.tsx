import { ScrollText } from "lucide-react";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { Item, ItemGroup, ItemHeader } from "@/components/ui/item";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { usePaged } from "@/hooks/use-paged";

interface Row {
  id: string;
  actor_name: string | null;
  action: string;
  target: string | null;
  detail: string | null;
  ip: string | null;
  created_at: string;
}
const ACTION_LABEL: Record<string, string> = {
  "login.success": "로그인 성공",
  "login.fail": "로그인 실패",
  register: "가입",
  signup: "아이디 가입",
  "account.upgrade": "PIN 계정 전환",
  "password.change": "비밀번호 변경",
  "password.reset": "비밀번호 재설정",
  "root.recover": "최고관리자 복구(설치 운영자)",
  "credential.check.fail": "기존 인증 정보 확인 실패",
  "account.code.issue": "일회용 계정 코드 발급",
  "email.verify": "로그인 이메일 확인",
  "token.recover.reveal": "토큰 확인",
  "token.recover.rotate": "토큰 재발급(복구)",
  "token.recover.fail": "토큰 복구 실패",
  "token.rotate": "토큰 회전",
  "pin.change": "PIN 변경",
  "pin.change.fail": "PIN 변경 실패",
  "admin.user.update": "사용자 변경",
  "admin.user.rotate_token": "토큰 회전(관리자)",
  "report.generate": "계정 보고서 생성",
};

export default function AdminAudit() {
  const { items, hasMore, loading, err, reload, loadMore } = usePaged<Row>("/admin/audit", 30);

  return (
    <section aria-labelledby="installation-audit" className="wm-settings grid min-w-0 gap-4">
      <header className="grid gap-1">
        <h2 id="installation-audit" className="text-t4 font-semibold">설치 감사 로그</h2>
        <p className="text-st11 text-body">설치 및 계정 관리 이력을 확인해요. 조직 활동은 조직 관리에서 따로 볼 수 있어요.</p>
      </header>
      {loading && <ListLoading>감사 로그를 불러오고 있어요.</ListLoading>}
      {err ? <Alert variant="destructive" className="grid gap-2">
        <p>{err}</p>
        <Button variant="outline" type="button" className="justify-self-start" onClick={reload}>다시 시도</Button>
      </Alert> : items.length ? <ItemGroup aria-label="설치 감사 이벤트" className="gap-0 wm-item-rows border-y border-line">
        {items.map((row) => <Item key={row.id} role="listitem" className="grid min-w-0 gap-3 px-0 py-3">
          <ItemHeader className="flex-wrap items-baseline gap-x-4 gap-y-1">
            <h3 className="min-w-0 break-words text-t6 font-semibold">
              {Object.hasOwn(ACTION_LABEL, row.action) ? ACTION_LABEL[row.action] : row.action}
            </h3>
            <time dateTime={row.created_at} className="text-st11 text-body">
              {new Date(row.created_at).toLocaleString("ko-KR")}
            </time>
          </ItemHeader>
          <dl className="m-0 grid min-w-0 gap-2 text-st11 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)]">
            {([["행위자", row.actor_name], ["상세", row.detail], ["IP", row.ip]] as const).map(([label, value]) => (
              <div key={label} className="grid min-w-0 gap-1">
                <dt className="font-semibold text-body">{label}</dt>
                <dd className="m-0 [overflow-wrap:anywhere]">{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
        </Item>)}
      </ItemGroup> : !loading && <EmptyList icon={ScrollText} message="설치 감사 로그가 없어요." />}
      {!err && hasMore && <Button type="button" variant="outline" className="justify-self-start"
        disabled={loading} onClick={loadMore}>더 보기</Button>}
    </section>
  );
}
