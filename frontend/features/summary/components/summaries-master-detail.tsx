import { ClipboardList } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";

import { api, type ApiError } from "@/lib/api";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { useConfirmation } from "@/components/shared/confirmation";
import { DatePicker } from "@/components/shared/date-picker";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ViewFilter } from "@/components/shared/view-filter";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { AccountRecordList, AccountRecordRow } from "@/features/legacy/components/account-record-list";
import { Textarea } from "@/components/ui/textarea";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { usePageWindow } from "@/hooks/use-paged";
import CommentsBar from "@/features/collaboration/components/comments-bar";
import GitLinkBar from "@/features/scm/components/git-link-bar";
import LinkBar from "@/features/legacy/components/link-bar";
import RepoLinkBar from "@/features/scm/components/repo-link-bar";
import ShareButton from "@/features/collaboration/components/share-button";

interface Summary {
  id: string;
  work_date: string;
  title: string | null;
  summary: string;
  source: string;
  created_at: string;
  updated_at: string;
}

type Period = "all" | "day" | "week" | "month";

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// 기준일 anchor 로부터 기간 [from, to] (YYYY-MM-DD) 계산. week=월~일(ISO), month=1일~말일.
function periodRange(period: Period, anchor: string): { from?: string; to?: string; label: string } {
  if (period === "all" || !anchor) return { label: "전체" };
  const d = new Date(anchor + "T00:00:00");
  const fmt = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  if (period === "day") return { from: anchor, to: anchor, label: anchor };
  if (period === "week") {
    const dow = (d.getDay() + 6) % 7; // 월=0
    const mon = new Date(d); mon.setDate(d.getDate() - dow);
    const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
    return { from: fmt(mon), to: fmt(sun), label: `${fmt(mon)} ~ ${fmt(sun)}` };
  }
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return { from: fmt(first), to: fmt(last), label: `${d.getFullYear()}년 ${d.getMonth() + 1}월` };
}

/** 기존 업무일지의 기간 필터, 목록, 상세 및 수정 화면. */
export default function SummariesMasterDetail() {
  const [period, setPeriod] = useState<Period>("all");
  const [anchor, setAnchor] = useState(todayStr());
  const range = useMemo(() => periodRange(period, anchor), [period, anchor]);

  const qs = range.from ? `/summaries?date_from=${range.from}&date_to=${range.to}` : `/summaries`;
  const list = usePageWindow<Summary>(qs, 15);

  const [selected, setSelected] = useState<Summary | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const { ask, dialog } = useConfirmation();

  const editButton = useRef<HTMLButtonElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);

  const [editing, setEditing] = useState(false);
  const [eTitle, setETitle] = useState("");
  const [eBody, setEBody] = useState("");
  const [eDate, setEDate] = useState("");

  function startEdit() {
    if (!selected) return;
    setErr("");
    setETitle(selected.title || "");
    setEBody(selected.summary);
    setEDate(selected.work_date);
    setEditing(true);
  }

  function cancelEdit() {
    setEditing(false);
    setErr("");
  }

  async function saveEdit() {
    if (busy || !selected || !eBody.trim()) return;
    setBusy(true); setErr("");
    try {
      const updated = await api<Summary>(`/summaries/${selected.id}`, {
        method: "PUT",
        body: JSON.stringify({ title: eTitle || null, summary: eBody, work_date: eDate || undefined }),
      });
      setSelected(updated);
      await list.reload();
      setEditing(false);
    } catch (ex) { setErr((ex as ApiError).message); }
    finally { setBusy(false); }
  }

  async function remove(id: string) {
    if (busy || !await ask("이 업무 항목을 삭제할까요?")) return;
    setBusy(true); setErr("");
    try {
      await api(`/summaries/${id}`, { method: "DELETE" });
      setSelected(null);
      await list.reload();
    } catch (ex) { setErr((ex as ApiError).message || "업무를 삭제하지 못했어요."); }
    finally { setBusy(false); }
  }

  return <div className="wm-settings grid min-w-0 gap-6">
    {dialog}
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-t4 font-semibold">내 업무일지</h2>
    </header>

    <div className="flex flex-wrap items-end gap-3">
      <ViewFilter label="기간" value={period} disabled={busy}
        choices={[["all", "전체"], ["day", "일별"], ["week", "주별"], ["month", "월별"]]}
        onValueChange={value => {
          setPeriod(value); setSelected(null); setEditing(false); setErr("");
        }} />
      {period !== "all" && <Field className="w-auto min-w-0">
        <FieldLabel htmlFor="summary-period-date">기준일</FieldLabel>
        <Input id="summary-period-date" type={period === "month" ? "month" : "date"} disabled={busy}
          value={period === "month" ? anchor.slice(0, 7) : anchor} onChange={(e) => {
            const value = e.target.value;
            setAnchor(period === "month" && value ? value + "-01" : value);
            setSelected(null); setEditing(false); setErr("");
          }} />
      </Field>}
      {range.from && <span className="text-st11 text-body">{range.label}</span>}
    </div>

    <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section aria-label="업무 목록" className="grid min-w-0 gap-3">
        <h3 className="text-t6 font-semibold">{list.count}{list.exhausted ? "" : "+"}건 <span className="text-st11 font-normal text-body">· 최신순</span></h3>
        {list.err ? <Alert variant="destructive" className="grid gap-2">
          {list.err}
          <Button type="button" variant="outline" className="justify-self-start" onClick={() => void list.reload()}>다시 시도</Button>
        </Alert> : list.loading ? <ListLoading>업무를 불러오고 있어요.</ListLoading> :
          !list.pageItems.length ? <EmptyList icon={ClipboardList} message="기록된 업무가 없어요." /> :
            <AccountRecordList>
              {list.pageItems.map(item => (
                <AccountRecordRow key={item.id} title={item.title || item.summary.slice(0, 40)}
                  selected={selected?.id === item.id} disabled={busy}
                  metadata={<>
                    <time dateTime={item.work_date}>{item.work_date}</time>
                    {item.source === "claude_code" && <span>AI 기록</span>}
                  </>}
                  onClick={() => {
                    setSelected(item); setEditing(false); setErr("");
                    requestAnimationFrame(() => detailTitle.current?.focus());
                  }} />
              ))}
            </AccountRecordList>}
        {!list.err && (list.page > 1 || list.hasNext) && list.pageItems.length > 0 && <nav aria-label="업무 목록 페이지" className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" disabled={list.page <= 1 || list.loading} onClick={() => void list.goto(list.page - 1)}>이전</Button>
          <span className="text-st11 text-body">{list.page} 페이지</span>
          <Button type="button" variant="outline" disabled={!list.hasNext || list.loading} onClick={() => void list.goto(list.page + 1)}>다음</Button>
        </nav>}
      </section>

      <section aria-label="업무 상세" className="grid min-w-0 gap-4 border-t pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
        {err && !editing && <Alert variant="destructive">{err}</Alert>}
        {!selected ? <EmptyList icon={ClipboardList} message="목록에서 살펴볼 업무를 선택해 주세요." /> : <>
          <header className="grid gap-2 border-b border-line pb-3">
            <h3 ref={detailTitle} tabIndex={-1} className="scroll-mt-24 text-t5 font-semibold [overflow-wrap:anywhere]">
              {selected.title || "제목 없는 업무"}
            </h3>
            <p className="text-st11 text-body">
              <time dateTime={selected.work_date}>{selected.work_date}</time> · 등록 {fmtDateTime(selected.created_at)}
            </p>
          </header>
          <p className="whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{selected.summary}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" ref={editButton} aria-haspopup="dialog" disabled={busy} onClick={startEdit}>수정</Button>
            <ShareButton kind="summary" itemId={selected.id} />
            <Button type="button" variant="outline" disabled={busy} onClick={() => void remove(selected.id)}>삭제</Button>
          </div>
          <SummaryRelations key={selected.id} id={selected.id} />
          {editing && <WorkspaceDialog title="업무 수정" close={cancelEdit} busy={busy} returnTo={editButton}>
            {err && <Alert variant="destructive" className="mb-3">{err}</Alert>}
            <SummaryForm id="edit-summary" title={eTitle} setTitle={setETitle} body={eBody} setBody={setEBody}
              date={eDate} setDate={setEDate} busy={busy} submit={saveEdit} cancel={cancelEdit} />
          </WorkspaceDialog>}
        </>}
      </section>
    </div>
  </div>;
}

function SummaryForm({ id, title, setTitle, body, setBody, date, setDate, busy, submit, cancel }: {
  id: string; title: string; setTitle: (value: string) => void;
  body: string; setBody: (value: string) => void; date: string; setDate: (value: string) => void;
  busy: boolean; submit: () => Promise<void>; cancel: () => void;
}) {
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && body.trim()) void submit();
  }

  return <form onSubmit={save} className="grid min-w-0 gap-3">
    <FieldGroup className="gap-4">
      <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)]">
        <Field className="min-w-0">
          <FieldLabel htmlFor={id + "-title"}>제목 (선택)</FieldLabel>
          <Input id={id + "-title"} data-initial-focus maxLength={200} value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field className="min-w-0">
          <FieldLabel htmlFor={id + "-date"}>업무 날짜 (선택)</FieldLabel>
          <DatePicker id={id + "-date"} label="업무 날짜 (선택)" value={date} disabled={busy} onChange={setDate} />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={id + "-body"}>업무 내용</FieldLabel>
        <Textarea id={id + "-body"} rows={6} required value={body} disabled={busy} onChange={(e) => setBody(e.target.value)} />
      </Field>
    </FieldGroup>
    <div className="flex justify-end gap-2 border-t pt-4">
      <Button type="button" variant="outline" disabled={busy} onClick={cancel}>취소</Button>
      <Button type="submit" aria-busy={busy} disabled={busy || !body.trim()}>저장</Button>
    </div>
  </form>;
}

function SummaryRelations({ id }: { id: string }) {
  return <div className="grid min-w-0 gap-2">
    <LinkBar kind="summary" id={id} />
    <RepoLinkBar kind="summary" id={id} />
    <GitLinkBar kind="summary" id={id} />
    <CommentsBar kind="summary" itemId={id} />
  </div>;
}
