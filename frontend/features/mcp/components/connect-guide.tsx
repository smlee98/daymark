import { Copy, LockKeyhole } from "lucide-react";
import { useState } from "react";
import { hasGitGuide, isConnected, useFeatures } from "@/hooks/use-features";
import { legacyTabHref } from "@/lib/workspace-navigation";
import TokenDisclosure from "@/features/mcp/components/token-disclosure";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

const scopes = [
  { key: "work", label: "업무관리만", path: "/mcp", name: "work-manager", description: "계정의 업무일지·이슈·목표" },
  { key: "git", label: "Git만", path: "/git/mcp", name: "work-manager-git", description: "Git 이슈·마일스톤" },
  { key: "both", label: "둘 다", path: "/all/mcp", name: "work-manager-all", description: "계정 기록과 Git 도구" },
];

function Command({ text, label }: { text: string; label: string }) {
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage("복사했어요.");
    } catch {
      setMessage("자동 복사가 안 돼요. 명령어를 선택해 직접 복사해 주세요.");
    }
  }
  return <div className="grid min-w-0 gap-2">
    <pre className="m-0 min-w-0 select-all whitespace-pre-wrap rounded-lg bg-muted px-4 py-3 text-t7 [overflow-wrap:anywhere]"><code>{text}</code></pre>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" onClick={copy}><Copy aria-hidden="true" />{label} 복사</Button>
      <span role="status" className="text-st11 text-body">{message}</span>
    </div>
  </div>;
}

function McpGuide({ base, connected, accountHref }: { base: string; connected: boolean; accountHref: string }) {
  const available = connected ? scopes : scopes.slice(0, 1);
  const [selection, setSelection] = useState("work");
  const scope = available.find(item => item.key === selection) ?? scopes[0];
  const url = base + scope.path;
  if (!base) return <Alert role="note">MCP 접속 주소가 없어요. 설치 관리자에게 공개 API 주소 설정을 요청하세요.</Alert>;

  return <section aria-label="Claude Code 연결 방법" className="grid min-w-0 gap-5">
    <p className="max-w-prose break-keep text-t6 text-body">터미널에서 <code>claude --version</code>으로 설치를 확인하세요. 이 안내는 개인 토큰용이며 공간별 토큰은 업무 홈에서 관리합니다.</p>
    <div className="grid min-w-0 gap-3 border-t py-4">
      <h2 className="text-t5 font-semibold">1. 사용할 도구 선택</h2>
      <div role="group" aria-label="도구 범위" className="flex flex-wrap gap-2">
        {available.map(item => <Button type="button" key={item.key} onClick={() => setSelection(item.key)}
          aria-pressed={scope === item} variant={scope === item ? "secondary" : "outline"}>{item.label}</Button>)}
      </div>
      <div className="grid min-w-0 gap-1 rounded-lg bg-muted px-3 py-2 text-t7 text-body">
        <p>{scope.description}</p>
        <code>{url}</code>
      </div>
    </div>
    <div className="grid min-w-0 gap-3 border-t pt-4 [&>button]:justify-self-start">
      <h2 className="text-t5 font-semibold">2. MCP 등록</h2>
      <Alert role="note" className="border-transparent bg-accent/60 px-3 py-2 text-body">
        <LockKeyhole aria-hidden="true" className="text-accent-foreground" />
        <p className="break-keep">등록 명령에는 개인 토큰이 포함돼요. 본인 터미널에서만 실행하고 명령어나 화면을 공유하지 마세요.</p>
      </Alert>
      <TokenDisclosure key={url} show="등록 명령 보기" hide="등록 명령 숨기기">
        {token => <Command label="등록 명령" text={`claude mcp add --scope user --transport http ${scope.name} "${url}" --header "Authorization: Bearer ${token}"`} />}
      </TokenDisclosure>
    </div>
    <div className="grid min-w-0 gap-3 border-t pt-4">
      <h2 className="text-t5 font-semibold">3. 연결 확인</h2>
      <Command label="확인 명령" text="claude mcp list" />
      <p className="break-keep text-t6 text-body"><code>{scope.name}</code> 연결을 확인하고 새 세션을 열어 보세요.
        {scope.key === "git" ? " 예: 등록한 저장소의 미해결 이슈 보여줘." : " 예: 오늘 업무를 정리해서 기록해 줘."}</p>
      <p className="break-keep text-t7 text-body">토큰이 노출됐다면 <a className="underline" href={accountHref}>내 계정</a>에서 재발급하고 다시 등록하세요. PIN 계정은 먼저 아이디로 전환하세요.</p>
    </div>
  </section>;
}

function GitGuide({ returnSpace }: { returnSpace?: string }) {
  return <section aria-label="GitLab 알림 설정" className="grid min-w-0 gap-4 break-keep text-t6 text-body">
    <h2 className="text-t5 font-semibold text-foreground">GitLab에서 직접 지정한 담당자와 멘션 알림 받기</h2>
    <p>설치 관리자가 설정에서 GitLab 웹훅 수신 주소와 시크릿을 준비해야 해요.</p>
    <p><a href={legacyTabHref("scm", returnSpace)} className="font-semibold underline">형상관리</a>에서 계정을 연결하고 내 레포의 <strong>알림 켜기</strong>를 선택하세요. 자동 등록에는 토큰의 api 권한과 해당 저장소의 Maintainer 권한이 필요해요.</p>
    <h3 className="border-t pt-4 font-semibold text-foreground">직접 등록하는 경우</h3>
    <ol className="m-0 grid list-decimal gap-2 rounded-lg bg-muted py-3 ps-8 pe-4 marker:font-semibold marker:text-accent-foreground">
      <li>해당 저장소에서 Settings → Webhooks를 엽니다.</li>
      <li>관리자가 확인한 URL과 Secret token을 입력합니다.</li>
      <li>Issues events와 Comments를 선택하고 Add webhook을 누릅니다.</li>
    </ol>
  </section>;
}

export default function ConnectGuide({ returnSpace, accountHref = "/account" }: { returnSpace?: string; accountHref?: string }) {
  const { features } = useFeatures();
  const [selected, setSelected] = useState<"mcp" | "git">("mcp");
  const mcp = !!features?.mcp.usable;
  const git = hasGitGuide(features?.scm);
  const showMcp = mcp && (selected === "mcp" || !git);
  const base = features?.public_api_url?.replace(/\/+$/, "") ?? "";
  return <div className="wm-settings grid min-w-0 gap-5 [overflow-wrap:anywhere]">
    <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1" role="group" aria-label="연동 방법">
      {mcp && <Button type="button" variant="ghost" className="px-2 text-body aria-pressed:bg-card aria-pressed:text-accent-foreground sm:px-3" aria-pressed={showMcp}
        onClick={() => setSelected("mcp")}>Claude Code 연동</Button>}
      {git && <Button type="button" variant="ghost" className="px-2 text-body aria-pressed:bg-card aria-pressed:text-accent-foreground sm:px-3" aria-pressed={!showMcp}
        onClick={() => setSelected("git")}>GitLab 알림</Button>}
    </div>
    <div className="w-full min-w-0">
      {showMcp ? <McpGuide base={base} accountHref={accountHref} connected={isConnected(features?.scm)} /> : git && <GitGuide returnSpace={returnSpace} />}
    </div>
  </div>;
}
