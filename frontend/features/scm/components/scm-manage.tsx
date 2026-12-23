import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@/lib/api";
import { legacyDashboardHref } from "@/lib/workspace-navigation";
import { ListLoading } from "@/components/shared/list-state";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { hasScmCapability, type ScmCapabilities } from "@/lib/scm-capabilities";
import ScmIssues from "@/features/scm/components/scm-issues";
import ScmMilestonesTab from "@/features/scm/components/scm-milestones-tab";
import ScmWikiTab from "@/features/scm/components/scm-wiki-tab";

interface Repo {
  project_id: string;
  path: string | null;
  name: string | null;
  favorite: boolean;
  open_issues_count?: number | null;
  accessible?: boolean;
}

const tabs = { issues: "이슈", milestones: "마일스톤", wiki: "위키" };
type Tab = keyof typeof tabs;
type Board = { state: "loading" | "invalid" | "failed" | "denied" | "empty" }
  | { state: "ready"; repos: Repo[] };
const label = (repo: Repo) => repo.path || repo.name || repo.project_id;

export default function ScmManage() {
  const [board, setBoard] = useState<Board>({ state: "loading" });
  const [selected, setSelected] = useState("");
  const [tab, setTab] = useState<Tab>("issues");
  const [provider, setProvider] = useState<ScmCapabilities>({});
  const pending = useRef<AbortController | null>(null);

  const deny = useCallback(() => {
    pending.current?.abort();
    setSelected("");
    setBoard({ state: "denied" });
  }, []);

  const load = useCallback((verifyToken: boolean) => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    const options = { signal: request.signal, cache: "no-store" } as const;
    const fetchRepos = () => api<{ items: Repo[] }>("/me/scm/repos?verify=true", options).then(({ items }) => {
      if (request.signal.aborted) return;
      // An omitted flag means the provider could not verify access.
      const repos = items.filter(item => item.accessible === true);
      if (!repos.length) {
        setBoard({ state: items.length ? "denied" : "empty" });
        return;
      }
      setSelected(previous => repos.some(repo => repo.project_id === previous) ? previous : repos[0].project_id);
      setBoard({ state: "ready", repos });
    });
    const response = verifyToken
      ? api<{ configured: boolean; connected: boolean; valid: boolean } & ScmCapabilities>("/me/scm/credential", options)
        .then(status => {
          if (request.signal.aborted) return;
          if (!status.configured || !status.connected || !status.valid) {
            setBoard({ state: "invalid" });
            return;
          }
          setProvider({ scm_type: status.scm_type, capabilities: status.capabilities });
          setTab("issues");
          return fetchRepos();
        })
      : fetchRepos();
    return response.catch(() => {
      if (!request.signal.aborted) setBoard({ state: "failed" });
    });
  }, []);

  useEffect(() => {
    void load(true);
    return () => pending.current?.abort();
  }, [load]);
  const refreshCounts = useCallback(() => { void load(false); }, [load]);

  if (board.state === "loading") return <ListLoading>저장소 접근 권한을 확인하고 있어요.</ListLoading>;
  if (board.state !== "ready") {
    const message = {
      invalid: "Git 연결을 확인해 주세요. 토큰이 만료됐을 수 있어요.",
      empty: "형상관리에서 작업할 저장소를 등록해 주세요.",
      denied: "저장소 접근 권한을 확인할 수 없어요.",
      failed: "저장소를 불러오지 못했어요.",
    }[board.state];
    return <section className="grid gap-3">
      <Alert variant={board.state === "empty" ? "default" : "destructive"}>{message}</Alert>
      <div className="flex flex-wrap gap-2">
        <Button asChild><a href={legacyDashboardHref("scm")}>형상관리로 이동</a></Button>
        <Button type="button" variant="outline" onClick={() => { setBoard({ state: "loading" }); void load(true); }}>다시 시도</Button>
      </div>
    </section>;
  }

  const [write, wiki, notes, members, milestones] = (["write", "wiki", "notes", "members", "milestones"] as const)
    .map(cap => hasScmCapability(provider, cap));
  const current = board.repos.find(item => item.project_id === selected) ?? board.repos[0];
  const id = current.project_id;
  return <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
    <section aria-label="내 저장소" className="grid min-w-0 gap-2">
      <h2 className="text-t5 font-semibold">내 저장소 {board.repos.length}</h2>
      <div className="grid max-h-60 min-w-0 gap-1 overflow-y-auto rounded-xl bg-muted/70 p-1.5 lg:max-h-[65vh]">
        {board.repos.map(repo => <Button key={repo.project_id} type="button"
          variant="ghost" aria-pressed={repo === current}
          onClick={() => setSelected(repo.project_id)}
          className="h-auto min-h-11 min-w-0 justify-start whitespace-normal py-2 text-left aria-pressed:bg-card aria-pressed:text-accent-foreground">
          {repo.favorite && <span aria-label="즐겨찾기">★</span>}
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label(repo)}</span>
          {!!repo.open_issues_count && <span className="text-st11 text-body">
            <span className="sr-only">열린 이슈 </span>{repo.open_issues_count}</span>}
        </Button>)}
      </div>
    </section>
    <section aria-label="저장소 작업" className="grid min-w-0 gap-4">
      <h2 className="text-t5 font-semibold [overflow-wrap:anywhere]">{label(current)}</h2>
      {provider.scm_type === "github" && <p className="text-st11 text-body">GitHub는 읽기 전용으로 연결돼요.</p>}
      <div role="group" aria-label="보기 선택" className="flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1">
        {(Object.keys(tabs) as Tab[]).filter(key => key !== "wiki" ? key !== "milestones" || milestones : wiki).map(key => <Button key={key} type="button"
          aria-pressed={tab === key} variant="ghost" className="text-body aria-pressed:bg-card aria-pressed:text-accent-foreground"
          onClick={() => setTab(key)}>{tabs[key]}</Button>)}
      </div>
      {tab === "issues" && <ScmIssues key={id} embeddedRepo={{ id, label: label(current) }}
        write={write} canReadNotes={notes} canReadMembers={members} canReadMilestones={milestones}
        onIssuesChanged={refreshCounts} onAccessDenied={deny} />}
      {milestones && tab === "milestones" && <ScmMilestonesTab key={id} write={write} projectId={id} onAccessDenied={deny} />}
      {wiki && tab === "wiki" && <ScmWikiTab key={id} projectId={id} onAccessDenied={deny} />}
    </section>
  </div>;
}
