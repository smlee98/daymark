import { Link2, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { LinkActions, LinkCandidates } from "@/components/shared/link-candidates";
import { EmptyList } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";

const labels = { summary: "업무", issue: "이슈", goal: "목표" };
type Item = { kind: keyof typeof labels; id: string };
type Candidate = Item & { label: string };
type Linked = Candidate & { link_id: string };
type Page = { items: { id: string; title: string | null; summary?: string }[] };

function key(item: Item) {
  return item.kind + "|" + item.id;
}

export default function LinkBar(props: Item) {
  return <ItemLinks key={key(props)} {...props} />;
}

function ItemLinks({ kind, id }: Item) {
  const [links, setLinks] = useState<Linked[]>([]);
  const [loadingChoices, setLoadingChoices] = useState(false);
  const [choices, setChoices] = useState<Candidate[] | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api<Linked[]>("/links?" + new URLSearchParams({ kind, id }), { signal })
      .then(items => { if (!signal.aborted) setLinks(items); })
      .catch(() => { if (!signal.aborted) setError("연결 목록을 불러오지 못했어요."); })
      .finally(() => { if (!signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [kind, id, revision]);

  function retry() {
    setBusy(true);
    setError("");
    setRevision(value => value + 1);
  }

  async function openPicker() {
    setLoadingChoices(true);
    setSelected("");
    try {
      const [summaries, issues, goals] = await Promise.all([
        api<Page>("/summaries?limit=50"), api<Page>("/issues?limit=50"), api<Page>("/goals"),
      ]);
      const excluded = new Set([key({ kind, id }), ...links.map(key)]);
      const options = (page: Page, type: Item["kind"]) => page.items.map(row => ({
        kind: type, id: row.id, label: row.title || row.summary?.slice(0, 30) || "제목 없음",
      }));
      setChoices([...options(summaries, "summary"), ...options(issues, "issue"), ...options(goals, "goal")]
        .filter(item => !excluded.has(key(item))));
    } catch {
      setLinks([]);
      setError("연결할 항목을 불러오지 못했어요.");
    } finally {
      setLoadingChoices(false);
    }
  }

  const target = choices?.find(item => key(item) === selected);

  async function change(link?: Linked) {
    if (busy || loadingChoices || (!link && !target)) return;
    setBusy(true);
    try {
      if (link) {
        await api("/links/" + encodeURIComponent(link.link_id), { method: "DELETE" });
        setLinks(items => items.filter(item => item.link_id !== link.link_id));
      } else if (target) {
        setLinks(await api<Linked[]>("/links", {
          method: "POST",
          body: JSON.stringify({ a_kind: kind, a_id: id, b_kind: target.kind, b_id: target.id }),
        }));
      }
    } catch {
      setLinks([]);
      setError(link ? "연결을 해제하지 못했어요." : "항목을 연결하지 못했어요.");
    } finally {
      setChoices(null);
      setBusy(false);
    }
  }

  return <section aria-label="업무 간 연결" className="wm-settings grid min-w-0 gap-2 py-1">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-st11 font-semibold text-body">업무 간 연결</h4>
      {error ? <Button type="button" size="sm" variant="outline" onClick={retry}>다시 시도</Button> :
        <Button ref={trigger} type="button" size="sm" className="min-h-9" variant="outline" aria-haspopup="dialog"
          disabled={busy || loadingChoices} aria-busy={loadingChoices} onClick={openPicker}>
          <Plus aria-hidden />{loadingChoices ? "불러오는 중…" : "업무 연결"}
        </Button>}
    </div>
    {error && <span role="alert" className="text-st11 text-destructive">{error}</span>}
    {links.map(link => <div key={link.link_id} className="flex min-w-0 items-center gap-2 border-t border-line py-2">
      <span className="min-w-0 text-st11 text-body [overflow-wrap:anywhere]">{labels[link.kind]}: {link.label}</span>
      <Button type="button" size="sm" variant="ghost" className="ml-auto shrink-0" disabled={busy || loadingChoices}
        aria-label={link.label + " 연결 해제"} onClick={() => void change(link)}>해제</Button>
    </div>)}
    {choices && <WorkspaceDialog title="업무 연결" close={() => setChoices(null)} returnTo={trigger} busy={busy}>
      {choices.length ? <div className="grid min-w-0 gap-4">
        <LinkCandidates label="업무 검색" selected={selected} onSelect={setSelected} disabled={busy}
          items={choices.map(item => ({ id: key(item), name: labels[item.kind] + " · " + item.label }))} />
        <LinkActions selection={target?.label} busy={busy} cancel={() => setChoices(null)} confirm={() => void change()} />
      </div> : <EmptyList icon={Link2} message="연결할 다른 항목이 없어요." />}
    </WorkspaceDialog>}
  </section>;
}
