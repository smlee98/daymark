import { GitBranch, Plus } from "lucide-react";
import { EmptyList } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Alert } from "@/components/ui/alert";
import { LinkActions, LinkCandidates } from "@/components/shared/link-candidates";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, type ApiError } from "@/lib/api";
import { scmUrl } from "@/lib/scm-url";
import { isConnected, useFeatures } from "@/hooks/use-features";
import { Button } from "@/components/ui/button";

interface Repo {
  project_id: string;
  path: string | null;
  name: string | null;
}

interface Linked extends Repo {
  link_id: string;
  web_url: string | null;
  favorite: boolean;
}

type LinkProps = { kind: "summary" | "issue" | "goal"; id: string };


export default function RepoLinkBar(props: LinkProps) {
  const { features } = useFeatures();
  return isConnected(features?.scm) ? <ConnectedRepoLinks key={props.kind + ":" + props.id} {...props} /> : null;
}

function ConnectedRepoLinks({ kind, id }: LinkProps) {
  const [links, setLinks] = useState<Linked[]>([]);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [available, setAvailable] = useState(false);
  const [adding, setAdding] = useState(false);
  const [sel, setSel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const query = new URLSearchParams({ kind, item_id: id }).toString();

  const load = useCallback((signal: AbortSignal) => Promise.all([
      api<{ items: Linked[] }>("/me/scm/links?" + query, { signal }),
      api<{ items: Repo[] }>("/me/scm/repos", { signal }),
    ]).then(([l, r]) => {
      if (signal.aborted) return;
      setLinks(l.items);
      setRepos(r.items);
      setAvailable(true);
    }, () => {
      if (signal.aborted) return;
      setLinks([]);
      setRepos([]);
      setAvailable(false);
      setAdding(false);
      setSel("");
    }), [query]);

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void load(request.signal);
    return () => request.abort();
  }, [load]);

  const linkedIds = new Set(links.map(l => l.project_id));
  const addable = repos.filter(r => !linkedIds.has(r.project_id));
  const choices = addable.map(r => ({ id: r.project_id, name: r.path || r.name || r.project_id }));
  const selected = choices.find(choice => choice.id === sel);

  function closePicker() {
    setSel("");
    setAdding(false);
    setError("");
  }

  async function mutate(linkId?: string) {
    const signal = controller.current?.signal;
    if (!signal || busy || (!linkId && !selected)) return;
    setBusy(true);
    setError("");
    try {
      if (linkId) {
        await api("/me/scm/links/" + encodeURIComponent(linkId), { method: "DELETE", signal });
      } else {
        await api("/me/scm/links", { method: "POST", signal, body: JSON.stringify({ kind, item_id: id, project_id: sel }) });
      }
      if (signal.aborted) return;
      await load(signal);
      if (!signal.aborted && !linkId) closePicker();
    } catch (ex) {
      if (signal.aborted) return;
      const status = (ex as ApiError).status;
      if (status === 401 || status === 403 || status === 404) {
        setLinks([]);
        setRepos([]);
        setAvailable(false);
        setAdding(false);
        setSel("");
      }
      setError(linkId ? "저장소 연결을 해제하지 못했어요." : "저장소를 연결하지 못했어요.");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  if ((!available || (!repos.length && !links.length)) && !error) return null;
  return (
    <section aria-label="저장소 연결" className="wm-settings mt-3 grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="m-0 text-st11 font-semibold text-body">저장소 연결</h4>
        {available && repos.length > 0 && <Button type="button" ref={trigger} className="min-h-9" variant="outline" size="sm"
          disabled={busy} aria-haspopup="dialog" onClick={() => { setError(""); setAdding(true); }}><Plus aria-hidden />저장소 추가</Button>}
      </div>
      {links.length > 0 && <ul className="m-0 grid min-w-0 list-none divide-y border-t border-line p-0">
        {links.map(l => {
          const name = l.path || l.name || "저장소";
          const href = scmUrl(l.web_url);
          const label = l.favorite ? "★ " + name : name;
          return <li key={l.link_id} className="flex min-w-0 items-center gap-2 py-2 text-st11 [overflow-wrap:anywhere]">
            {href ? <a className="min-w-0 underline underline-offset-2" href={href} target="_blank" rel="noopener noreferrer">{label}</a> : <span>{label}</span>}
            <Button type="button" className="ml-auto shrink-0" variant="ghost" size="sm" disabled={busy} aria-label={name + " 연결 해제"} onClick={() => void mutate(l.link_id)}>해제</Button>
          </li>;
        })}
      </ul>}
      {adding && <WorkspaceDialog title="저장소 연결" close={closePicker} returnTo={trigger} busy={busy}>
        {choices.length ? <div className="grid min-w-0 gap-4">
          <LinkCandidates label="저장소 검색" items={choices} selected={sel} onSelect={setSel} disabled={busy} />
          {error && <Alert variant="destructive">{error}</Alert>}
          <LinkActions selection={selected?.name} busy={busy} cancel={closePicker} confirm={() => void mutate()} />
        </div> : <EmptyList icon={GitBranch} message="연결할 저장소가 없어요." />}
      </WorkspaceDialog>}
      {!adding && error && <Alert variant="destructive">{error}</Alert>}
    </section>
  );
}
