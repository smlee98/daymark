import { GitBranch, Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { api, AUTH_CHANGED, type ApiError } from "@/lib/api";
import { hasScmCapability, type ScmCapabilities } from "@/lib/scm-capabilities";
import { scmUrl } from "@/lib/scm-url";
import { refreshFeatures } from "@/hooks/use-features";
import { useConfirmation } from "@/components/shared/confirmation";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const PAGE = 10;
const CREDENTIAL = "/me/scm/credential";
const REPOS = "/me/scm/repos";
const row = "grid min-w-0 gap-2 border-t border-border py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center";
const group = "grid min-w-0 gap-3 border-t pt-5";

interface Status extends ScmCapabilities {
  connected: boolean;
  valid: boolean;
  username: string | null;
  scm_type: string | null;
  base_url: string | null;
  configured: boolean;
  identity_changed?: boolean;
}
interface Repo {
  project_id: string;
  path: string | null;
  name: string | null;
  web_url: string | null;
  favorite: boolean;
  accessible?: boolean;
  webhook_on?: boolean;
}
interface Found {
  id: number | string;
  path: string;
  name: string;
  open_issues_count: number | null;
}
interface Search {
  items: Found[];
  next_page: number | null;
  total_pages: number | null;
}

function denied(error: unknown) {
  return [401, 403].includes((error as ApiError | undefined)?.status ?? 0);
}

export default function ScmPanel() {
  const [session, setSession] = useState(0);
  useEffect(() => {
    const reset = () => setSession(value => value + 1);
    window.addEventListener(AUTH_CHANGED, reset);
    return () => window.removeEventListener(AUTH_CHANGED, reset);
  }, []);
  return <Connection key={session} />;
}

function Connection() {
  const id = useId();
  const { ask, dialog } = useConfirmation();
  const [status, setStatus] = useState<Status | null>(null);
  const [revision, setRevision] = useState(0);
  const [pat, setPat] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const epoch = useRef(0);

  useEffect(() => {
    const ctrl = new AbortController();
    api<Status>(CREDENTIAL, { signal: ctrl.signal, cache: "no-store" })
      .then(result => { if (!ctrl.signal.aborted) setStatus(result); })
      .catch(() => { if (!ctrl.signal.aborted) setError("Git 연결 상태를 확인하지 못했어요."); });
    return () => { ctrl.abort(); epoch.current += 1; };
  }, [revision]);

  function reload() {
    setStatus(null);
    setError("");
    setNotice("");
    setPat("");
    setRevision(value => value + 1);
  }

  async function change(method: "POST" | "DELETE", token?: string) {
    const version = epoch.current;
    setPat("");
    setError("");
    setNotice("");
    setBusy(true);
    try {
      if (method === "POST") {
        const result = await api<Status>(CREDENTIAL, { method, body: JSON.stringify({ pat: token, scm_type: status?.scm_type, base_url: status?.base_url }) });
        if (version !== epoch.current) return;
        setStatus(result);
        setNotice(result.identity_changed
          ? "다른 계정으로 연결했어요. 내 레포 목록을 다시 확인해 주세요."
          : "Git 계정을 연결했어요.");
      } else {
        await api(CREDENTIAL, { method });
        if (version !== epoch.current) return;
        setStatus(current => current && { ...current, connected: false, username: null });
        setNotice("Git 계정 연결을 해제했어요.");
      }
      void refreshFeatures();
    } catch (ex) {
      if (version !== epoch.current) return;
      if ((ex as ApiError).status === 409) {
        setStatus(null);
        setError("Git 설정이 변경됐어요. 다시 시도해 연결할 주소를 확인해 주세요.");
        return;
      }
      if (denied(ex)) setStatus(null);
      setError(method === "POST" ? "Git 계정을 연결하지 못했어요. 토큰과 권한을 확인해 주세요." : "Git 계정 연결을 해제하지 못했어요.");
    } finally {
      if (version === epoch.current) setBusy(false);
    }
  }

  return <div className="wm-settings grid min-w-0 gap-5">
    {dialog}
    <section aria-labelledby={id + "-connection"} className="grid min-w-0 gap-3">
      <h2 className="text-t4 font-semibold" id={id + "-connection"}>형상관리 연동</h2>
      {error && <Alert variant="destructive">{error}</Alert>}
      {notice && <p role="status" className="text-st11 text-body">{notice}</p>}
      {!status ? error
        ? <Button type="button" variant="outline" className="justify-self-start" onClick={reload}>다시 시도</Button>
        : <ListLoading>연결 상태를 확인하고 있어요.</ListLoading>
        : !status.configured
          ? <p className="text-st11 text-body">아직 Git 서비스가 설정되지 않았어요. 사용하려면 설치 관리자에게 문의하세요.</p>
          : <>
            {status.scm_type && <Badge variant="outline">{status.scm_type === "github" ? "GitHub" : "GitLab"}</Badge>}
            {status.base_url && <p className="break-all text-st11 text-body">{status.base_url}</p>}
            {status.scm_type === "github" && <p className="text-st11 text-body">GitHub는 읽기 전용이에요. 저장소와 이슈 검색은 불러온 페이지 안에서만 적용돼요.</p>}
            {status.connected && status.valid ? <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="whitespace-normal [overflow-wrap:anywhere]">연결됨{status.username ? " · @" + status.username : ""}</Badge>
            </div> : <form className="grid min-w-0 gap-3" onSubmit={event => {
              event.preventDefault();
              if (!busy && pat.trim()) void change("POST", pat.trim());
            }}>
              {status.connected && <Alert variant="destructive">저장된 토큰을 사용할 수 없어요. 새 토큰으로 다시 연결해 주세요.</Alert>}
              {status.scm_type === "github" ? <p className="text-st11 text-body">GitHub.com에서 필요한 저장소만 허용한 fine-grained 토큰을 발급해 주세요. 저장소 메타데이터와 이슈 읽기 권한이 필요해요. 토큰은 암호화해 저장합니다.</p>
                : <p className="text-st11 text-body">GitLab에서 개인 액세스 토큰을 발급해 주세요. 읽기에는 <code>read_api</code>, 쓰기에는 <code>api</code> 권한이 필요해요. 토큰은 암호화해 저장합니다.</p>}
              <div className="grid min-w-0 gap-2">
                <Label htmlFor={id + "-pat"}>개인 액세스 토큰</Label>
                <Input id={id + "-pat"} type="password" autoComplete="off" disabled={busy}
                  placeholder={status.scm_type === "github" ? "새 PAT (예: github_pat_...)" : "새 PAT (예: glpat-...)"} value={pat} onChange={event => setPat(event.target.value)} />
              </div>
              <Button type="submit" disabled={!pat.trim() || busy} className="justify-self-start"
                aria-busy={busy}>{status.connected ? "재연결" : "연결"}</Button>
            </form>}
            {status.connected && <div><Button type="button" variant="outline" disabled={busy} onClick={async () => {
                const version = epoch.current;
                if (await ask("이 서버의 저장된 토큰을 삭제할까요? 등록한 저장소는 유지돼요.") && version === epoch.current) {
                  await change("DELETE");
                }
              }}>연결 해제</Button></div>}
          </>}
    </section>
    {status?.configured && status.connected && status.valid && !busy
      && <Repositories key={revision + ":" + status.scm_type + ":" + status.username} webhooks={hasScmCapability(status, "webhooks")} />}
  </div>;
}

function Repositories({ webhooks }: { webhooks: boolean }) {
  const id = useId();
  const { ask, dialog } = useConfirmation();
  const [repos, setRepos] = useState<Repo[]>([]);
  const [repoPage, setRepoPage] = useState(1);
  const [repoLoading, setRepoLoading] = useState(true);
  const [repoError, setRepoError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);

  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState({ page: 1, text: "" });
  const [projects, setProjects] = useState<Search | null>(null);
  const [projectLoading, setProjectLoading] = useState(true);
  const [projectError, setProjectError] = useState("");
  const [revision, setRevision] = useState(0);
  const life = useRef<AbortController | null>(null);
  const projectRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (blocked) return;
    const ctrl = new AbortController();
    api<{ items: Repo[] }>(REPOS + "?verify=true", { signal: ctrl.signal, cache: "no-store" })
      .then(({ items }) => { if (!ctrl.signal.aborted) setRepos(items); })
      .catch(ex => {
        if (ctrl.signal.aborted) return;
        setRepos([]);
        if (denied(ex)) {
          setProjects(null);
          setBlocked(true);
        }
        setRepoError("등록한 레포를 불러오지 못했어요.");
      })
      .finally(() => { if (!ctrl.signal.aborted) setRepoLoading(false); });
    return () => ctrl.abort();
  }, [revision, blocked]);

  useEffect(() => {
    if (blocked) return;
    const ctrl = new AbortController();
    projectRequest.current = ctrl;
    const qs = new URLSearchParams({ page: String(query.page), per_page: String(PAGE) });
    if (query.text) qs.set("search", query.text);
    api<Search>("/me/scm/projects?" + qs, { signal: ctrl.signal, cache: "no-store" })
      .then(items => { if (!ctrl.signal.aborted) setProjects(items); })
      .catch(ex => {
        if (ctrl.signal.aborted) return;
        setProjects(null);
        if (denied(ex)) {
          setRepos([]);
          setBlocked(true);
        }
        setProjectError("프로젝트를 불러오지 못했어요.");
      })
      .finally(() => { if (!ctrl.signal.aborted) setProjectLoading(false); });
    return () => ctrl.abort();
  }, [query, blocked]);

  function reloadRepos() {
    setRepos([]);
    setRepoError("");
    setRepoLoading(true);
    setRevision(value => value + 1);
  }

  function search(page: number, text: string) {
    projectRequest.current?.abort();
    setProjects(null);
    setProjectError("");
    setProjectLoading(true);
    setQuery({ page, text: text.trim() });
  }

  async function mutate(operation: (signal?: AbortSignal) => Promise<void>, message: string) {
    if (busy || blocked) return;
    const signal = life.current?.signal;
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      await operation(signal);
      if (signal?.aborted) return;
      setNotice(message);
      reloadRepos();
    } catch (ex) {
      if (signal?.aborted) return;
      setActionError("레포 변경을 완료하지 못했어요. 연결과 권한을 확인해 주세요.");
      if (denied(ex)) {
        setProjects(null);
        setRepos([]);
        setBlocked(true);
      } else {
        reloadRepos();
      }
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  const repoPath = (projectId: string) => REPOS + "/" + encodeURIComponent(projectId);
  const available = !blocked && !busy && !repoLoading && !repoError;
  const removed = repos.filter(repo => repo.accessible === false);
  const registered = new Set(repos.map(repo => repo.project_id));
  const total = Math.max(1, Math.ceil(repos.length / PAGE));
  const currentPage = Math.min(total, repoPage);

  return <>
    {dialog}
    {notice && <p role="status" className="text-st11 text-body">{notice}</p>}
    {actionError && <Alert variant="destructive">{actionError}</Alert>}
    {blocked ? <Alert variant="destructive" className="grid gap-2">
      <p>레포와 프로젝트에 접근할 수 없어요.</p>
      <Button type="button" variant="outline" className="justify-self-start" onClick={() => {
        setActionError("");
        setBlocked(false);
        reloadRepos();
        search(1, query.text);
      }}>다시 시도</Button>
    </Alert> : <>
      <section aria-labelledby={id + "-repos"} className={group}>
        <h3 id={id + "-repos"} className="text-t5 font-semibold">내 레포</h3>
        <p className="text-st11 text-body">작업할 레포를 등록하면 Git 보드와 AI 기능에서 사용할 수 있어요.</p>
        {repoError && <Alert variant="destructive" className="grid gap-2">
          <p>{repoError}</p>
          <Button type="button" variant="outline" className="justify-self-start" onClick={reloadRepos}>다시 시도</Button>
        </Alert>}
        {repoLoading ? <ListLoading>레포를 불러오는 중…</ListLoading>
          : !repoError && (repos.length === 0
            ? <EmptyList icon={GitBranch} message="아직 등록한 레포가 없어요. 아래 레포 추가에서 등록할 수 있어요." />
            : <p className="text-st11 text-body">등록한 레포 {repos.length}개</p>)}
        {removed.length > 0 && <Button type="button" variant="outline" className="justify-self-start" disabled={!available} onClick={async () => {
          const signal = life.current?.signal;
          if (!signal || !await ask("접근 불가 레포 " + removed.length + "개를 목록에서 제거할까요?") || signal.aborted) return;
          await mutate(async signal => {
            for (const repo of removed) await api(repoPath(repo.project_id), { method: "DELETE", signal });
            setRepoPage(1);
          }, "접근할 수 없는 레포를 제거했어요.");
        }}>접근 불가 {removed.length}개 정리</Button>}
        {repos.slice((currentPage - 1) * PAGE, currentPage * PAGE).map(repo => {
          const name = repo.path || repo.name || repo.project_id;
          const href = repo.accessible === false ? undefined : scmUrl(repo.web_url);
          const favorite = repo.favorite ? "즐겨찾기 해제" : "즐겨찾기";
          const webhook = repo.webhook_on ? "알림 끄기" : "알림 켜기";
          return <div key={repo.project_id} className={row}>
            <div className="min-w-0 break-words text-st10 [overflow-wrap:anywhere]">
              {href ? <a href={href} target="_blank" rel="noreferrer" className="font-semibold text-accent-foreground underline">{name}</a>
                : <span className="font-semibold">{name}</span>}
              {repo.accessible === false && <p className="text-st11 text-body">접근 불가</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={!available} aria-label={name + " " + favorite}
                onClick={() => void mutate(async signal => {
                  await api(repoPath(repo.project_id), {
                    method: "PATCH", body: JSON.stringify({ favorite: !repo.favorite }), signal,
                  });
                  setRepoPage(1);
                }, "즐겨찾기를 변경했어요.")}>{favorite}</Button>
              {webhooks && <Button type="button" variant="outline" disabled={!available || repo.accessible === false} aria-label={name + " " + webhook}
                onClick={() => void mutate(async signal => {
                  await api(repoPath(repo.project_id) + "/webhook", { method: repo.webhook_on ? "DELETE" : "POST", signal });
                }, repo.webhook_on ? "알림을 껐어요." : "알림을 켰어요.")}>{webhook}</Button>}
              <Button type="button" variant="outline" disabled={!available} aria-label={name + " 제거"} onClick={async () => {
                const signal = life.current?.signal;
                if (!signal || !await ask("이 레포를 목록에서 제거할까요?") || signal.aborted) return;
                await mutate(async signal => { await api(repoPath(repo.project_id), { method: "DELETE", signal }); }, "레포를 제거했어요.");
              }}>제거</Button>
            </div>
          </div>;
        })}
        <PageControls page={currentPage} total={total} onPage={setRepoPage} label="등록한 레포 페이지" />
      </section>
      <section aria-labelledby={id + "-projects"} className={group}>
        <h3 id={id + "-projects"} className="text-t5 font-semibold">레포 추가</h3>
        <form className="grid min-w-0 gap-2" onSubmit={(event: FormEvent) => {
          event.preventDefault();
          search(1, searchText);
        }}>
          <Label htmlFor={id + "-query"}>프로젝트 이름</Label>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Input id={id + "-query"} placeholder="이름으로 검색 (비우면 전체)" value={searchText} onChange={event => setSearchText(event.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="outline">검색</Button>
              {(searchText || query.text) && <Button type="button" variant="outline" onClick={() => {
                setSearchText("");
                search(1, "");
              }}>전체</Button>}
            </div>
          </div>
        </form>
        {projectError && <Alert variant="destructive" className="grid gap-2">
          <p>{projectError}</p>
          <Button type="button" variant="outline" className="justify-self-start" onClick={() => search(query.page, query.text)}>다시 시도</Button>
        </Alert>}
        {projectLoading && <p role="status" className="text-st11 text-body">프로젝트를 불러오는 중…</p>}
        {projects && !projects.items.length && <EmptyList icon={Search} message="프로젝트가 없어요." />}
        {projects?.items.map(project => {
          const name = project.path || project.name;
          return <div key={project.id} className={row}>
            <div className="min-w-0 text-st10 [overflow-wrap:anywhere]">
              <p className="font-semibold">{name}</p>
              {project.open_issues_count != null && <p className="text-st11 text-body">이슈 {project.open_issues_count}</p>}
            </div>
            {registered.has(String(project.id)) ? <p className="text-st11 text-body">등록됨</p>
              : <Button type="button" disabled={!available} aria-label={name + " 추가"} className="justify-self-start" onClick={() => void mutate(
                async signal => { await api(REPOS, { method: "POST", body: JSON.stringify({ project_id: project.id }), signal }); },
                "레포를 추가했어요.",
              )}>추가</Button>}
          </div>;
        })}
        {projects && <PageControls page={query.page} total={projects.total_pages} hasNext={!!projects.next_page}
          label="프로젝트 페이지" onPage={page => search(page, query.text)} />}
      </section>
    </>}
  </>;
}

function PageControls({ page, total, hasNext, label, onPage }: {
  page: number; total: number | null; hasNext?: boolean; label: string; onPage: (page: number) => void;
}) {
  const known = total != null && total > 0 ? total : null;
  const forward = known == null ? hasNext : page < known;
  if (page <= 1 && !forward) return null;
  const pages = known == null ? [page]
    : [...new Set([1, page - 1, page, page + 1, known].filter(value => value >= 1 && value <= known))];
  return <nav aria-label={label} className="flex flex-wrap items-center gap-2">
    <Button type="button" variant="outline" disabled={page <= 1} aria-label="이전 페이지" onClick={() => onPage(page - 1)}>이전</Button>
    {pages.map((value, index) => <span key={value} className="inline-flex items-center gap-2">
      {index > 0 && value - pages[index - 1] > 1 && <span aria-hidden="true">…</span>}
      <Button type="button" variant={value === page ? "secondary" : "outline"} aria-label={value + " 페이지"}
        aria-current={value === page ? "page" : undefined} onClick={() => onPage(value)}>{value}</Button>
    </span>)}
    <Button type="button" variant="outline" disabled={!forward} aria-label="다음 페이지" onClick={() => onPage(page + 1)}>다음</Button>
  </nav>;
}
