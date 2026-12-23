import { useEffect, useId, useMemo, useReducer, useRef, useState } from "react";

import { api, AUTH_CHANGED, type ApiError } from "@/lib/api";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { useConfirmation } from "@/components/shared/confirmation";
import { ScheduleGrid } from "@/features/calendar/components/schedule-grid";
import { ScheduleToolbar } from "@/features/calendar/components/schedule-toolbar";
import { dayLabel, monday, todayISO, type ScheduleMode as Mode } from "@/features/calendar/lib/schedule-date";
import type { ScheduleEntry } from "@/features/calendar/lib/schedule-layout";
import { Alert } from "@/components/ui/alert";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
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
}
interface Issue {
  id: string;
  title: string;
  status: string;
  priority: string;
  opened_at: string;
  resolution: string | null;
}
interface Goal {
  id: string;
  title: string;
  status: string;
  target_date: string | null;
}
interface Work {
  period_start: string;
  period_end: string;
  summaries: Summary[];
  issues: Issue[];
  goals: Goal[];
}

type JournalEntry = { id: string; date: string | null; title: string | null; href: string };
export default function WorkCalendar({
  source,
  editable = false,
  initialDate,
  initialMode = "month",
  onAccessDenied,
}: {
  source: "me" | { userId: string };
  editable?: boolean;
  initialDate?: string;
  initialMode?: Mode;
  onAccessDenied?: () => void;
}) {
  const base = source === "me" ? "/me/work" : `/admin/users/${encodeURIComponent(source.userId)}/work`;
  return <WorkCalendarView key={base} base={base} editable={editable && source === "me"}
    initialDate={initialDate} initialMode={initialMode} onAccessDenied={onAccessDenied} />;
}

export function WorkspaceJournalCalendar({ entries, onCreate }: {
  entries: JournalEntry[]; onCreate?: (iso: string) => void;
}) {
  return <WorkCalendarView entries={entries} onCreate={onCreate} />;
}

type CalendarSource =
  | { base: string; editable: boolean; initialDate?: string; initialMode: Mode; onAccessDenied?: () => void;
    entries?: never; onCreate?: never }
  | { entries: JournalEntry[]; onCreate?: (iso: string) => void;
    base?: never; editable?: never; initialDate?: never; initialMode?: never; onAccessDenied?: never };

function WorkCalendarView({ base, editable, initialDate, initialMode = "month", onAccessDenied, entries, onCreate }: CalendarSource) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [anchor, setAnchor] = useState(() => initialDate ?? todayISO());
  const [day, setSelected] = useState(anchor);
  const [revision, reload] = useReducer((n: number) => n + 1, 0);
  const [result, setResult] = useState<{ key: string; work?: Work; error?: string } | null>(null);
  const [changeDenied, setChangeDenied] = useState(false);

  const period = mode === "week" ? "weekly" : mode === "day" ? "daily" : "monthly";
  const query = base ? `${base}?period=${period}&date=${anchor}` : null;
  const key = `${query}:${revision}`;
  const current = result?.key === key ? result : null;
  const work = current?.work;

  useEffect(() => {
    if (!base) return;
    window.addEventListener(AUTH_CHANGED, reload);
    return () => window.removeEventListener(AUTH_CHANGED, reload);
  }, [base]);
  useEffect(() => {
    if (!query) return;
    const request = new AbortController();
    api<Work>(query, { signal: request.signal }).then(
      value => { if (!request.signal.aborted) setResult({ key, work: value }); },
      (error: ApiError) => {
        if (request.signal.aborted) return;
        const denied = [401, 403, 404].includes(error.status);
        if (denied) onAccessDenied?.();
        setResult({ key, error: denied ? "캘린더를 볼 수 없어요." : "캘린더를 불러오지 못했어요." });
      },
    );
    return () => request.abort();
  }, [key, query, onAccessDenied]);

  const summariesByDay = useMemo(() => {
    const days: Record<string, Summary[]> = {};
    for (const item of work?.summaries ?? []) (days[item.work_date] ??= []).push(item);
    return days;
  }, [work]);
  const issuesByDay = useMemo(() => {
    const days: Record<string, Issue[]> = {};
    for (const item of work?.issues ?? []) (days[fmtDateTime(item.opened_at).slice(0, 10)] ??= []).push(item);
    return days;
  }, [work]);
  const journals = useMemo(() => {
    const days: Record<string, JournalEntry[]> = {};
    const undated: JournalEntry[] = [];
    for (const entry of entries ?? []) {
      if (entry.date) (days[entry.date] ??= []).push(entry);
      else undated.push(entry);
    }
    return { days, undated };
  }, [entries]);
  const schedule: ScheduleEntry[] = [];
  function append(id: string, date: string, title: string, tone: ScheduleEntry["tone"]) {
    schedule.push({ id, title, start: date, end: date, tone });
  }
  for (const entry of entries ?? []) {
    if (entry.date) append(entry.id, entry.date, entry.title?.trim() || "제목 없는 업무일지", "journal");
  }
  for (const item of work?.summaries ?? []) {
    append(item.id, item.work_date, item.title?.trim() || item.summary, "journal");
  }
  for (const [date, issues] of Object.entries(issuesByDay)) {
    for (const issue of issues) append(issue.id, date, issue.title, "issue");
  }
  for (const goal of work?.goals ?? []) {
    if (goal.target_date) append(goal.id, goal.target_date, goal.title, "goal");
  }

  // Reuse a loaded period for selections inside it. Crossing its boundary
  // changes the request key, so old entries never appear under a new heading.
  function navigate(iso: string, next = mode) {
    const samePeriod = next === mode && (mode === "week" ? monday(iso) === monday(anchor)
      : mode === "day" ? iso === anchor : iso.slice(0, 7) === anchor.slice(0, 7));
    if (!samePeriod) setAnchor(iso);
    setChangeDenied(false);
    setSelected(iso);
    setMode(next);
  }

  return (
    <section className="wm-settings @container grid min-w-0 gap-3" aria-label={entries ? "업무일지 캘린더" : "업무 캘린더"}>
      <ScheduleToolbar day={day} select={navigate} mode={mode} onMode={next => navigate(day, next)} />
      {(entries || work || (!current && mode !== "agenda")) && <ScheduleGrid entries={schedule} mode={mode} day={day} select={navigate}
        create={onCreate && { label: "업무일지 작성", run: iso => { navigate(iso); onCreate(iso); } }}
        openDay={iso => navigate(iso, "day")} />}
      {mode !== "agenda" && <div className="grid min-w-0 gap-3 border-t border-line pt-3">
        {entries && <section className="grid min-w-0 gap-3" aria-label="선택한 날짜 업무일지">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-t6 font-semibold tabular-nums" aria-live="polite">
              <time dateTime={day}>{dayLabel(day)}</time> 업무일지
              <span className="ml-2 text-t7 font-medium text-muted-foreground">{journals.days[day]?.length ?? 0}건</span>
            </h3>
            <div className="flex flex-wrap gap-2">
              {mode !== "day" && <Button type="button" variant="outline" onClick={() => navigate(day, "day")}>일간으로 보기</Button>}
              {onCreate && <Button type="button" aria-haspopup="dialog" onClick={() => onCreate(day)}>이 날짜에 업무일지 작성</Button>}
            </div>
          </div>
          {journals.days[day]?.length ? <JournalLinks entries={journals.days[day]} />
            : <Empty className="min-h-24 p-4">
              <EmptyDescription role="status">이 날짜에 업무일지가 없어요.</EmptyDescription>
            </Empty>}
        </section>}
        {work && changeDenied && <Alert variant="destructive">이 업무를 변경할 수 없어요.</Alert>}
        {work && (
          <DayPanel key={day} iso={day} summaries={summariesByDay[day] ?? []} issues={issuesByDay[day] ?? []}
            goals={work.goals.filter(goal => goal.target_date === day)} editable={!!editable}
            onChanged={denied => { setChangeDenied(denied); reload(); }}
            onOpen={mode === "day" ? undefined : () => navigate(day, "day")} />
        )}
      </div>}
      {!entries && !current && <p role="status" className="text-st11 text-body">불러오는 중…</p>}
      {current?.error && (
        <div className="grid gap-2">
          <Alert variant="destructive">{current.error}</Alert>
          <Button type="button" variant="outline" className="justify-self-start" onClick={reload}>다시 시도</Button>
        </div>
      )}
      {journals.undated.length > 0 && <section className="grid min-w-0 gap-2 border-t pt-4" aria-label="날짜 없는 업무일지">
        <h3 className="text-t6 font-semibold">날짜 없는 업무일지</h3>
        <JournalLinks entries={journals.undated} />
      </section>}
    </section>
  );
}

function JournalLinks({ entries }: { entries: JournalEntry[] }) {
  return <ul className="m-0 min-w-0 list-none divide-y border-y p-0">
    {entries.map(item => <li key={item.id}>
      <a className="block rounded-sm py-3 text-st11 font-medium break-keep [overflow-wrap:anywhere] underline-offset-4 hover:text-accent-foreground hover:underline"
        href={item.href}>{item.title?.trim() || "제목 없는 업무일지"}</a>
    </li>)}
  </ul>;
}

function DayPanel({
  iso, summaries, issues, goals, editable, onChanged, onOpen,
}: {
  iso: string;
  summaries: Summary[];
  issues: Issue[];
  goals: Goal[];
  editable: boolean;
  onChanged: (denied: boolean) => void;
  onOpen?: () => void;
}) {
  const [detailId, setDetailId] = useState<string>();
  const detailTrigger = useRef<HTMLButtonElement>(null);
  const detail = summaries.find(item => item.id === detailId);
  const [editId, setEditId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputId = useId();
  const opener = useRef<HTMLButtonElement | null>(null);
  const { ask, dialog } = useConfirmation();

  function reset() {
    setEditId(null);
    setTitle("");
    setSummary("");
    setOpen(false);
    setError("");
  }
  function startEdit(item: Summary, trigger: HTMLButtonElement) {
    opener.current = trigger;
    setEditId(item.id);
    setTitle(item.title ?? "");
    setSummary(item.summary);
    setError("");
    setOpen(true);
  }
  async function mutate(path: string, request: RequestInit) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(path, request);
      reset();
      onChanged(false);
    } catch (ex) {
      const status = (ex as ApiError).status;
      if ([401, 403, 404].includes(status)) onChanged(true);
      else setError("업무 변경을 저장하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }
  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!editId || !summary.trim()) return;
    void mutate(`/summaries/${editId}`, {
      method: "PUT",
      body: JSON.stringify({ title: title || null, summary }),
    });
  }

  return (
    <section className="grid min-w-0 content-start gap-3" aria-label="선택한 날짜 업무">
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-t6 font-bold">{dayLabel(iso)} 업무</h3>
        <div className="flex flex-wrap gap-2">
          {onOpen && <Button type="button" variant="outline" onClick={onOpen}>일간으로 보기</Button>}
        </div>
      </div>
      {!open && error && <Alert variant="destructive">{error}</Alert>}
      {editable && <Dialog open={open} onOpenChange={next => { if (!next && !busy) reset(); }}>
        <DialogContent showCloseButton={false} className="sm:max-w-lg" onCloseAutoFocus={event => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
        }}>
          <DialogHeader>
            <DialogTitle>업무 수정</DialogTitle>
            <DialogDescription>{iso} 업무 기록</DialogDescription>
          </DialogHeader>
          <form id={inputId} aria-label="업무 수정" aria-busy={busy}
            onSubmit={save} className="grid gap-4">
            <Field className="gap-2">
              <FieldLabel htmlFor={inputId + "-title"}>제목 (선택)</FieldLabel>
              <Input id={inputId + "-title"} placeholder="제목(선택)" value={title}
                disabled={busy} onChange={e => setTitle(e.target.value)} />
            </Field>
            <Field className="gap-2">
              <FieldLabel htmlFor={inputId + "-content"}>업무 내용</FieldLabel>
              <Textarea id={inputId + "-content"} placeholder="이 날 한 업무를 상세히 적으세요 (여러 줄 가능)"
                value={summary} rows={5} required disabled={busy} onChange={e => setSummary(e.target.value)} />
            </Field>
            {error && <Alert variant="destructive">{error}</Alert>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={reset}>취소</Button>
              <Button type="submit" aria-busy={busy} disabled={busy || !summary.trim()}>
                수정 저장
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>}
      {!summaries.length && <Empty className="min-h-24 p-4">
        <EmptyDescription role="status">이 날 기록된 업무가 없습니다.</EmptyDescription>
      </Empty>}
      {summaries.map(item => (
        <article key={item.id} className="grid min-w-0 gap-2 border-t py-3">
          <Button type="button" variant="link" aria-haspopup="dialog" disabled={busy}
            className="h-auto min-h-10 w-fit max-w-full justify-start whitespace-normal px-0 text-left text-t6 font-semibold text-foreground"
            onClick={event => {
              detailTrigger.current = event.currentTarget;
              setDetailId(item.id);
            }}>
            <span className="line-clamp-2 [overflow-wrap:anywhere]">{item.title || item.summary}</span>
          </Button>
          <p className="text-st11 text-body">
            {item.source === "claude_code" ? "Claude Code" : "직접"} · 등록 {fmtDateTime(item.created_at)}
          </p>
          {editable && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" disabled={busy} aria-haspopup="dialog" onClick={event => startEdit(item, event.currentTarget)}>수정</Button>
              <ShareButton kind="summary" itemId={item.id} />
              <Button type="button" variant="outline" disabled={busy} onClick={async () => {
                if (await ask("이 업무 요약을 삭제할까요?")) await mutate(`/summaries/${item.id}`, { method: "DELETE" });
              }}>삭제</Button>
            </div>
          )}
        </article>
      ))}
      {detail && <WorkspaceDialog title="업무 상세" returnTo={detailTrigger} close={() => setDetailId(undefined)}>
        <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere]">
          {detail.title && <h3 className="text-t5 font-semibold">{detail.title}</h3>}
          <p tabIndex={-1} data-initial-focus className="whitespace-pre-wrap text-st10">{detail.summary}</p>
          {editable && <LinkBar kind="summary" id={detail.id} />}
          {editable && <RepoLinkBar kind="summary" id={detail.id} />}
        </div>
      </WorkspaceDialog>}
      {issues.length > 0 && (
        <div className="grid gap-2 border-t pt-3">
          <h3 className="text-st10 font-semibold">이 날 등록된 이슈</h3>
          <ul className="m-0 list-none space-y-1 p-0 text-st11 text-body">
            {issues.map(issue => <li key={issue.id}>[{issue.status}/{issue.priority}] {issue.title}</li>)}
          </ul>
        </div>
      )}
      {goals.length > 0 && (
        <div className="grid gap-2 border-t pt-3">
          <h3 className="text-st10 font-semibold">이 날 목표일</h3>
          <ul className="m-0 list-none space-y-1 p-0 text-st11 text-body">
            {goals.map(goal => <li key={goal.id}>[{goal.status}] {goal.title}</li>)}
          </ul>
        </div>
      )}
    </section>
  );
}
