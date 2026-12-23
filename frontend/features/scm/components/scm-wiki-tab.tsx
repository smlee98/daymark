import { EmptyList } from "@/components/shared/list-state";
import { BookOpen } from "lucide-react";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { useEffect, useId, useRef, useState } from "react";

import { api, type ApiError } from "@/lib/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface WikiItem {
  slug: string;
  title: string;
  content?: string | null;
}
type Props = { projectId: string; onAccessDenied?: () => void };
type Draft = { slug?: string; title: string; content: string };

const denied = (error: ApiError) => [401, 403, 404].includes(error.status);

export default function ScmWikiTab(props: Props) {
  return <Wiki key={props.projectId} {...props} />;
}

function Wiki({ projectId, onAccessDenied }: Props) {
  const [wikis, setWikis] = useState<WikiItem[] | null>(null);
  const [selected, setSelected] = useState<WikiItem | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [listError, setListError] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const detailRequest = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const detail = useRef<HTMLElement>(null);
  const fields = useId();

  useEffect(() => () => {
    detailRequest.current?.abort();
    mutation.current?.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ project_id: projectId });
    void api<{ items: WikiItem[] }>("/me/scm/wikis?" + params, { signal: controller.signal, cache: "no-store" }).then(
      ({ items }) => { if (!controller.signal.aborted) setWikis(items); },
      (failure: ApiError) => {
        if (controller.signal.aborted) return;
        detailRequest.current?.abort();
        setOpening(null);
        setSelected(null);
        if (denied(failure)) {
          setDraft(null);
          onAccessDenied?.();
        }
        setListError(true);
      },
    );
    return () => controller.abort();
  }, [projectId, revision, onAccessDenied]);

  function reload() {
    setWikis(null);
    setListError(false);
    setRevision(value => value + 1);
  }

  async function open(slug: string) {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setOpening(slug);
    setError("");
    setDraft(null);
    setSelected(null);
    detail.current?.focus({ preventScroll: true });
    try {
      const params = new URLSearchParams({ project_id: projectId, slug });
      const page = await api<WikiItem>("/me/scm/wikis?" + params, { signal: controller.signal, cache: "no-store" });
      if (!controller.signal.aborted) setSelected(page);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (denied(failure as ApiError)) {
        setWikis(null);
        setListError(true);
        onAccessDenied?.();
      } else setError("페이지를 열지 못했어요. 목록에서 다시 선택해 주세요.");
    } finally {
      if (!controller.signal.aborted) setOpening(null);
    }
  }

  function start(page?: WikiItem) {
    detailRequest.current?.abort();
    setOpening(null);
    setError("");
    setDraft({ slug: page?.slug, title: page?.title ?? "", content: page?.content ?? "" });
  }

  function closeDraft() {
    setDraft(null);
    setError("");
  }

  async function save() {
    if (!draft?.title.trim() || busy) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError("");
    try {
      const saved = await api<WikiItem>("/me/scm/wikis", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({ project_id: projectId, slug: draft.slug, title: draft.title.trim(), content: draft.content }),
      });
      if (controller.signal.aborted) return;
      setDraft(null);
      setSelected(saved);
      reload();
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (denied(failure as ApiError)) {
        setSelected(null);
        reload();
        setError("페이지를 저장하지 못했어요. 위키 쓰기 권한을 확인해 주세요.");
      } else setError("페이지를 저장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div className="wm-settings grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
    {listError ? <Alert variant="destructive" className="grid gap-2 xl:col-span-2">
      위키 목록을 불러오지 못했어요.
      <Button type="button" variant="outline" className="justify-self-start" onClick={reload}>다시 시도</Button>
    </Alert> : !wikis ? <p role="status" className="text-st11 text-body">위키를 불러오는 중이에요.</p> : <>
      <section aria-label="위키 페이지" className="grid min-w-0 content-start gap-3 border-t pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-t5 font-semibold">페이지 {wikis.length}</h2>
          <Button type="button" aria-haspopup="dialog" disabled={busy} onClick={() => start()}>+ 새 페이지</Button>
        </div>
        {!wikis.length && <EmptyList icon={BookOpen} message="위키 페이지가 없어요." />}
        {wikis.map(wiki => <Button type="button" key={wiki.slug} onClick={() => void open(wiki.slug)}
          aria-label={wiki.title} aria-pressed={(opening ?? selected?.slug) === wiki.slug} disabled={busy}
          variant={(opening ?? selected?.slug) === wiki.slug ? "secondary" : "outline"}
          className="h-auto min-h-12 min-w-0 justify-start whitespace-normal px-3 py-2 text-start [overflow-wrap:anywhere]">
          <span className="min-w-0">
            {wiki.title}
            <span className="block text-t7 font-normal text-body">{wiki.slug}</span>
          </span>
        </Button>)}
      </section>
      <section aria-label="위키 상세" tabIndex={-1} ref={detail} className="grid min-w-0 content-start gap-3 rounded-xl border bg-muted/35 p-3 sm:p-4">
        {error && !draft && <Alert variant="destructive">{error}</Alert>}
        {opening ? <p role="status" className="text-st11 text-body">페이지를 불러오는 중이에요.</p>
          : selected ? <article className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="min-w-0 text-t4 font-semibold">{selected.title}</h2>
              <Button type="button" variant="outline" aria-haspopup="dialog" disabled={busy} onClick={() => start(selected)}>수정</Button>
            </div>
            <p className="whitespace-pre-wrap border-t pt-3 text-st10 text-body">{selected.content || "(내용 없음)"}</p>
          </article> : <p className="text-st11 text-body">목록에서 페이지를 선택하거나 새 페이지를 만드세요.</p>}
      </section>
    </>}
    {draft && <WorkspaceDialog title={draft.slug ? "위키 페이지 수정" : "새 위키 페이지"} close={closeDraft} busy={busy}>
      <form aria-label="위키 작성" className="grid min-w-0 gap-3" onSubmit={event => { event.preventDefault(); void save(); }}>
        <div className="grid min-w-0 gap-1">
          <Label htmlFor={fields + "-title"}>페이지 제목</Label>
          <Input id={fields + "-title"} data-initial-focus required disabled={busy} placeholder="페이지 제목" value={draft.title}
            onChange={event => setDraft({ ...draft, title: event.target.value })} />
        </div>
        <div className="grid min-w-0 gap-1">
          <Label htmlFor={fields + "-body"}>내용 (Markdown)</Label>
          <Textarea id={fields + "-body"} disabled={busy} placeholder="내용(Markdown)" rows={12} value={draft.content}
            onChange={event => setDraft({ ...draft, content: event.target.value })} />
        </div>
        {error && <Alert variant="destructive">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={closeDraft}>취소</Button>
          <Button type="submit" aria-busy={busy} disabled={busy || !draft.title.trim()}>저장</Button>
        </div>
      </form>
    </WorkspaceDialog>}
  </div>;
}
