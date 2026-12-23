import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { api, type ApiError } from "@/lib/api";
import { scmUrl } from "@/lib/scm-url";
import { isConnected, useFeatures } from "@/hooks/use-features";

import { GitBranch, GitPullRequest, Plus } from "lucide-react";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Alert } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { LinkActions, LinkCandidates } from "@/components/shared/link-candidates";
import { Button } from "@/components/ui/button";

type TargetType = "issue" | "milestone";
interface GitLink {
  link_id: string;
  project_id: string;
  target_type: TargetType;
  target_iid: number;
  title: string | null;
  web_url: string | null;
}
interface Repo { project_id: string; path: string | null; name: string | null; }
interface Candidate { iid: number; title: string; }
type LinkProps = { kind: "summary" | "issue" | "goal"; id: string };

export default function GitLinkBar(props: LinkProps) {
  const { features } = useFeatures();
  return isConnected(features?.scm) ? <ConnectedGitLinks key={props.kind + ":" + props.id} {...props} /> : null;
}

function ConnectedGitLinks({ kind, id }: LinkProps) {
  const [links, setLinks] = useState<GitLink[]>([]);
  const [available, setAvailable] = useState(false);
  const [adding, setAdding] = useState(false);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [repo, setRepo] = useState("");
  const [ttype, setTtype] = useState<TargetType>("issue");
  const [results, setResults] = useState<{ repo: string; type: TargetType; items: Candidate[] } | null>(null);
  const [target, setTarget] = useState("");
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [repoRetry, retryRepos] = useState(0);
  const [targetRetry, retryTargets] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const fields = useId();
  const query = new URLSearchParams({ kind, item_id: id }).toString();

  const load = useCallback((signal: AbortSignal) => api<{ items: GitLink[] }>("/me/scm/item-links?" + query, { signal }).then(r => {
      if (signal.aborted) return;
      setLinks(r.items);
      setAvailable(true);
    }, () => {
      if (signal.aborted) return;
      setLinks([]);
      setAvailable(false);
      setAdding(false);
    }), [query]);

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  useEffect(() => {
    if (!adding) return;
    const request = new AbortController();
    const { signal } = request;
    void api<{ items: Repo[] }>("/me/scm/repos", { signal }).then(r => {
      if (signal.aborted) return;
      setRepos(r.items);
      setRepo(r.items[0]?.project_id ?? "");
      setLoadingTargets(r.items.length > 0);
    }).catch(() => {
      if (!signal.aborted) setLoadError("저장소 목록을 불러오지 못했어요.");
    }).finally(() => {
      if (!signal.aborted) setLoadingRepos(false);
    });
    return () => request.abort();
  }, [adding, repoRetry]);

  useEffect(() => {
    if (!adding || !repo) return;
    const request = new AbortController();
    const { signal } = request;
    const projectFilter = "project_id=" + encodeURIComponent(repo);
    async function getTargets() {
      try {
        const result = ttype === "issue"
          ? (await api<{ items: Candidate[] }>("/me/scm/issues?" + projectFilter + "&state=all&per_page=20", { signal })).items
          : (await api<{ items: { id: number; title: string }[] }>("/me/scm/milestones?" + projectFilter, { signal })).items
            .map(x => ({ iid: x.id, title: x.title }));
        if (!signal.aborted) setResults({ repo, type: ttype, items: result });
      } catch {
        if (!signal.aborted) setLoadError("Git 항목을 불러오지 못했어요.");
      } finally {
        if (!signal.aborted) setLoadingTargets(false);
      }
    }
    void getTargets();
    return () => request.abort();
  }, [adding, repo, ttype, targetRetry]);

  function resetTarget(waiting: boolean) {
    setTarget("");
    setResults(null);
    setLoadingTargets(waiting);
    setLoadError("");
    setError("");
  }

  function closePicker() {
    setAdding(false);
    resetTarget(false);
  }

  function openPicker() {
    resetTarget(false);
    setLoadingRepos(true);
    setRepos([]);
    setRepo("");
    setTtype("issue");
    setAdding(true);
  }

  const cands = results?.repo === repo && results.type === ttype ? results.items : [];
  const choices = cands.map(c => ({ id: String(c.iid), name: ttype === "issue" ? "#" + c.iid + " " + c.title : c.title }));
  const selected = choices.find(choice => choice.id === target);
  const validTarget = !!repo && !loadingTargets && !!selected;

  async function mutate(linkId?: string) {
    const signal = controller.current?.signal;
    if (!signal || busy || (!linkId && !validTarget)) return;
    setBusy(true);
    setError("");
    try {
      if (linkId) {
        await api("/me/scm/item-links/" + encodeURIComponent(linkId), { method: "DELETE", signal });
      } else {
        await api("/me/scm/item-links", {
          method: "POST", signal,
          body: JSON.stringify({ kind, item_id: id, project_id: repo, target_type: ttype, target_iid: Number(target) }),
        });
      }
      if (signal.aborted) return;
      await load(signal);
      if (!signal.aborted && !linkId) closePicker();
    } catch (ex) {
      if (signal.aborted) return;
      const status = (ex as ApiError).status;
      if (status === 401 || status === 403 || status === 404) {
        setLinks([]);
        setAvailable(false);
        setAdding(false);
      }
      setError(linkId ? "Git 연결을 해제하지 못했어요." : "Git 항목을 연결하지 못했어요.");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  if (!available && !error) return null;
  return (
    <section aria-label="Git 연결" className="wm-settings mt-3 @container grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="m-0 text-st11 font-semibold text-body">Git 연결</h4>
        {available && <Button type="button" ref={trigger} className="min-h-9" variant="outline" size="sm"
          disabled={busy} aria-haspopup="dialog" onClick={openPicker}><Plus aria-hidden />Git 항목 추가</Button>}
      </div>
      {links.length > 0 && <ul className="m-0 grid min-w-0 list-none divide-y border-t border-line p-0">
        {links.map(l => {
          const label = l.title || "#" + l.target_iid;
          const href = scmUrl(l.web_url);
          return <li key={l.link_id} className="flex min-w-0 items-center gap-2 py-2 text-st11 [overflow-wrap:anywhere]">
            <span className="text-body">{l.target_type === "issue" ? "이슈" : "마일스톤"}</span>
            {href ? <a className="min-w-0 underline underline-offset-2" href={href} target="_blank" rel="noopener noreferrer">{label}</a> : <span>{label}</span>}
            <Button type="button" className="ml-auto shrink-0" variant="ghost" size="sm" disabled={busy} aria-label={label + " 연결 해제"} onClick={() => void mutate(l.link_id)}>해제</Button>
          </li>;
        })}
      </ul>}
      {adding && <WorkspaceDialog title="Git 이슈·마일스톤 연결" close={closePicker} returnTo={trigger} busy={busy}>
        <div className="grid min-w-0 gap-4">
          {repos.length > 0 && <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor={fields + "-repo"}>저장소</Label>
              <FieldSelect id={fields + "-repo"} value={repo} disabled={busy}
                onValueChange={nextValue => { resetTarget(true); setRepo(nextValue); }}>
                {repos.map(r => <Choice key={r.project_id} value={r.project_id}>{r.path || r.name || r.project_id}</Choice>)}
              </FieldSelect>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor={fields + "-type"}>연결 유형</Label>
              <FieldSelect id={fields + "-type"} value={ttype} disabled={busy}
                onValueChange={nextValue => { resetTarget(true); setTtype(nextValue === "milestone" ? "milestone" : "issue"); }}>
                <Choice value="issue">이슈</Choice>
                <Choice value="milestone">마일스톤</Choice>
              </FieldSelect>
            </div>
          </div>}
          {loadingRepos || loadingTargets ? <ListLoading>연결 후보를 불러오고 있어요.</ListLoading> :
            loadError ? <Alert variant="destructive" className="grid gap-2">
              {loadError}
              <Button type="button" variant="outline" className="justify-self-start" onClick={() => {
                resetTarget(!!repo);
                if (repo) retryTargets(value => value + 1);
                else { setLoadingRepos(true); retryRepos(value => value + 1); }
              }}>다시 시도</Button>
            </Alert> : !repo ? <EmptyList icon={GitBranch} message="등록된 저장소가 없어요." /> :
              !choices.length ? <EmptyList icon={GitPullRequest} message="연결할 Git 항목이 없어요." /> :
                <LinkCandidates key={repo + ":" + ttype} label="Git 항목 검색" items={choices} selected={target} onSelect={setTarget} disabled={busy} />}
          {error && <Alert variant="destructive">{error}</Alert>}
          <LinkActions selection={validTarget ? selected?.name : undefined} busy={busy} cancel={closePicker} confirm={() => void mutate()} />
        </div>
      </WorkspaceDialog>}
      {!adding && error && <Alert variant="destructive">{error}</Alert>}
    </section>
  );
}
