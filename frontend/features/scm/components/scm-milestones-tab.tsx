import { EmptyList } from "@/components/shared/list-state";
import { Milestone } from "lucide-react";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useEffect, useId, useRef, useState } from "react";

import { DatePicker } from "@/components/shared/date-picker";
import { api, type ApiError } from "@/lib/api";
import { scmUrl } from "@/lib/scm-url";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface Milestone {
  id: number;
  title: string;
  description: string | null;
  state: string;
  start_date: string | null;
  due_date: string | null;
  web_url: string | null;
}
type Props = { projectId: string; write?: boolean; onAccessDenied?: () => void };
type Draft = { title: string; desc: string; start: string; due: string };
const blank: Draft = { title: "", desc: "", start: "", due: "" };
const denied = (error: ApiError) => [401, 403, 404].includes(error.status);

export default function ScmMilestonesTab(props: Props) {
  return <Milestones key={props.projectId} {...props} />;
}

function Milestones({ projectId, write = true, onAccessDenied }: Props) {
  const [filter, setFilter] = useState("active");
  const [result, setResult] = useState<{ query: string; items: Milestone[] } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [listError, setListError] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const query = filter + ":" + revision;
  const items = result?.query === query ? result.items : null;
  const mutation = useRef<AbortController | null>(null);
  const fields = useId();

  useEffect(() => () => mutation.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ project_id: projectId });
    if (filter !== "all") params.set("state", filter);
    void api<{ items: Milestone[] }>("/me/scm/milestones?" + params, { signal: controller.signal, cache: "no-store" }).then(
      result => { if (!controller.signal.aborted) setResult({ query, items: result.items }); },
      (failure: ApiError) => {
        if (controller.signal.aborted) return;
        setListError(true);
        if (denied(failure)) {
          setDraft(null);
          onAccessDenied?.();
        }
      },
    );
    return () => controller.abort();
  }, [filter, onAccessDenied, projectId, query]);

  function clearList() {
    setListError(false);
    setResult(null);
  }

  function reload() {
    clearList();
    setRevision(value => value + 1);
  }

  const invalidDates = !!draft?.start && !!draft.due && draft.start > draft.due;
  function closeDraft() {
    setDraft(null);
    setError("");
  }

  async function mutate(milestone?: Milestone) {
    if (!write || busy || (!milestone && (!draft?.title.trim() || invalidDates))) return;
    const controller = new AbortController();
    mutation.current = controller;
    const change = milestone ? {
      milestone_id: milestone.id, state_event: milestone.state === "active" ? "close" : "activate",
    } : draft ? {
      title: draft.title.trim(), description: draft.desc || undefined,
      start_date: draft.start || undefined, due_date: draft.due || undefined,
    } : {};
    setBusy(true);
    setError("");
    try {
      await api("/me/scm/milestones", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({ project_id: projectId, ...change }),
      });
      if (controller.signal.aborted) return;
      if (!milestone) setDraft(null);
      reload();
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (denied(failure as ApiError)) {
        reload();
        setError("변경 내용을 저장하지 못했어요. 마일스톤 쓰기 권한을 확인해 주세요.");
      } else setError("변경 내용을 저장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section aria-label="마일스톤" className="wm-settings grid min-w-0 gap-3 border-t pt-3">
    <div className="flex flex-wrap items-end gap-3">
      <div className="grid gap-1">
        <Label htmlFor={fields + "-state"}>상태</Label>
        <FieldSelect id={fields + "-state"} className="min-w-28" value={filter} disabled={busy}
          onValueChange={nextValue => { clearList(); setError(""); setFilter(nextValue); }}>
          <Choice value="active">활성</Choice>
          <Choice value="closed">닫힘</Choice>
          <Choice value="all">전체</Choice>
        </FieldSelect>
      </div>
      {write && <Button type="button" size="lg" disabled={busy || !items} aria-haspopup="dialog" aria-expanded={draft !== null}
        onClick={() => { setDraft(blank); setError(""); }}>+ 새 마일스톤</Button>}
    </div>
    {write && <p className="text-st11 text-body">마일스톤을 만들거나 상태를 바꾸려면 토큰에 <code>api</code> 권한이 필요해요.</p>}
    {listError ? <Alert variant="destructive" className="grid gap-2">
      마일스톤을 불러오지 못했어요.
      <Button type="button" variant="outline" className="justify-self-start" onClick={reload}>다시 시도</Button>
    </Alert> : !items ? <p role="status" className="text-st11 text-body">마일스톤을 불러오는 중이에요.</p> : <>
      {!draft && error && <Alert variant="destructive">{error}</Alert>}
      {!items.length && <EmptyList icon={Milestone} message="선택한 상태의 마일스톤이 없어요." />}
      {items.map(item => {
        const href = scmUrl(item.web_url);
        const active = item.state === "active";
        return <article key={item.id} className="grid min-w-0 gap-2 border-t pt-3 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="grid min-w-0 gap-1">
              <h2 className="text-t6 font-semibold">{href
                ? <a href={href} target="_blank" rel="noopener noreferrer" className="rounded-sm underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{item.title}</a>
                : item.title}</h2>
              <span className="w-fit rounded-full bg-muted px-2 py-1 text-t7 text-body">{active ? "활성" : item.state === "closed" ? "닫힘" : item.state}</span>
            </div>
            {write && <Button type="button" variant="outline" disabled={busy} onClick={() => void mutate(item)}>
              {active ? "닫기" : "다시 열기"}
            </Button>}
          </div>
          {(item.start_date || item.due_date) && <p className="text-st11 text-body">
            {item.start_date && <>시작 <time dateTime={item.start_date}>{item.start_date}</time></>}
            {item.start_date && item.due_date && " · "}
            {item.due_date && <>마감 <time dateTime={item.due_date}>{item.due_date}</time></>}
          </p>}
          {item.description && <p className="whitespace-pre-wrap text-st11 text-body">{item.description}</p>}
        </article>;
      })}
    </>}
    {write && draft && <WorkspaceDialog title="새 마일스톤" close={closeDraft} busy={busy}>
      <form aria-label="새 마일스톤" className="grid min-w-0 gap-4"
        onSubmit={event => { event.preventDefault(); void mutate(); }}>
        <div className="grid gap-1">
          <Label htmlFor={fields + "-title"}>제목</Label>
          <Input id={fields + "-title"} placeholder="제목" data-initial-focus disabled={busy} required value={draft.title}
            onChange={event => setDraft({ ...draft, title: event.target.value })} />
        </div>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1">
            <Label htmlFor={fields + "-start"}>시작</Label>
            <DatePicker id={fields + "-start"} label="시작" disabled={busy} value={draft.start}
              onChange={start => setDraft({ ...draft, start })} />
          </div>
          <div className="grid min-w-0 gap-1">
            <Label htmlFor={fields + "-due"}>마감</Label>
            <DatePicker id={fields + "-due"} label="마감" disabled={busy} value={draft.due}
              onChange={due => setDraft({ ...draft, due })} />
          </div>
        </div>
        <div className="grid gap-1">
          <Label htmlFor={fields + "-desc"}>설명 (선택)</Label>
          <Textarea id={fields + "-desc"} placeholder="설명(선택)" disabled={busy} value={draft.desc}
            onChange={event => setDraft({ ...draft, desc: event.target.value })} />
        </div>
        {invalidDates && <Alert variant="destructive">마감일을 시작일과 같거나 그 이후로 지정해 주세요.</Alert>}
        {error && <Alert variant="destructive">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={closeDraft}>취소</Button>
          <Button type="submit" aria-busy={busy} disabled={busy || !draft.title.trim() || invalidDates}>생성</Button>
        </div>
      </form>
    </WorkspaceDialog>}
  </section>;
}
