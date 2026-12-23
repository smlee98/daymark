import { useConfirmation } from "@/components/shared/confirmation";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { EmptyList } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { CalendarDays, ChevronLeft, ChevronRight, UsersRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, AUTH_CHANGED, downloadFile, type ApiError } from "@/lib/api";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { isConnected, useFeatures } from "@/hooks/use-features";

interface Cell {
  report_id: string;
  generated_at: string;
  model: string;
  has_docx: boolean;
}
interface Section {
  period_start: string;
  period_end: string;
  label?: string;
  reports: Record<string, Cell | null>;
}
interface Overview {
  month: string;
  users: { user_id: string; display_name: string }[];
  weeks: Section[];
  monthly: Section;
  report_options?: ReportOptions;
}
export interface ReportOptions {
  provider: "openai" | "ollama";
  allow_report_data: boolean;
  ai_ready: boolean;
  schedule_mode: "off" | "basic" | "ai";
  weekly_hour: number;
  monthly_hour: number;
  template: Template;
}
type Template = "standard" | "brief";

export function reportProvider(provider: ReportOptions["provider"]) {
  return provider === "ollama" ? "Ollama" : "OpenAI 호환";
}

export function reportSchedule(options: ReportOptions) {
  if (options.schedule_mode === "off") return "자동 생성: 꺼짐";
  const mode = options.schedule_mode === "basic" ? "기본 보고서" : "AI 보고서";
  return `자동 생성: ${mode} · 매주 일요일 ${options.weekly_hour}시, 매월 말일 ${options.monthly_hour}시 (한국 시간)`;
}
interface Report {
  id: string;
  period_type: string;
  period_start: string;
  period_end: string;
  content_md: string;
  model: string;
  generated_at: string;
  has_docx: boolean;
}

function curMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function shiftMonth(ym: string, delta: number) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function monthLabel(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return `${y}년 ${m}월`;
}

type Period = "weekly" | "monthly";
type Preview = { report: Report; userName: string };

const row = "flex min-w-0 flex-wrap items-center gap-2";
const text = "text-st11 text-body [overflow-wrap:anywhere]";

function denied(error: unknown) {
  return [401, 403, 404].includes((error as ApiError)?.status);
}

export default function AdminReports() {
  const [month, setMonth] = useState(curMonth);
  const [tab, setTab] = useState<Period>("weekly");
  const [session, setSession] = useState(0);
  useEffect(() => {
    const reset = () => setSession(value => value + 1);
    window.addEventListener(AUTH_CHANGED, reset);
    return () => window.removeEventListener(AUTH_CHANGED, reset);
  }, []);
  return <section className="wm-settings grid min-w-0 gap-4" aria-label="보고서 관리">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-t4 font-semibold">보고서 관리</h2>
      <div className={row} role="group" aria-label="보고서 조회 월">
        <div className="flex items-center gap-1 rounded-xl bg-muted p-1">
        <Button type="button" variant="ghost" aria-label="이전 달" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft aria-hidden="true" /></Button>
        <p aria-live="polite" className="text-t6 font-semibold tabular-nums">{monthLabel(month)}</p>
        <Button type="button" variant="ghost" aria-label="다음 달" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight aria-hidden="true" /></Button>
        </div>
        {month !== curMonth() && <Button type="button" variant="outline" onClick={() => setMonth(curMonth())}>이번 달</Button>}
      </div>
    </header>
    <MonthReports key={month + ":" + session} month={month} tab={tab} setTab={setTab} />
  </section>;
}

function MonthReports({ month, tab, setTab }: {
  month: string;
  tab: Period;
  setTab: (tab: Period) => void;
}) {
  const { features } = useFeatures();
  const { ask, dialog } = useConfirmation();
  const [ov, setOverview] = useState<Overview | null>(null);
  const [method, setMethod] = useState<"basic" | "ai">("basic");
  const [template, setTemplate] = useState<Template | null>(null);
  const options = ov?.report_options;
  const aiReady = options?.ai_ready === true && options.allow_report_data;
  const mode = options ? method : "ai";
  const canGenerate = options ? mode === "basic" || aiReady : isConnected(features?.llm);
  const selectedTemplate = template ?? options?.template ?? "standard";
  const transferContents = selectedTemplate === "brief" ? "업무 건수, 보고 기간과 작성 지침"
    : "업무 기록·이슈 내용, 목표 제목, 보고 기간과 작성 지침";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ start: string; done: number; total: number } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const scope = useRef<AbortController | null>(null);
  const action = useRef(false);
  const opener = useRef<HTMLButtonElement | null>(null);

  const fail = useCallback((cause: unknown, message: string) => {
    if (denied(cause)) {
      setOverview(null);
      setPreview(null);
      setError("보고서에 접근할 수 없어요.");
    } else {
      setError(message);
    }
  }, []);

  const fetchOverview = useCallback((signal: AbortSignal) =>
    api<Overview>("/admin/reports/overview?" + new URLSearchParams({ month }), { signal, cache: "no-store" })
      .then(result => {
        if (signal.aborted) return null;
        setOverview(result);
        return result;
      })
      .catch(cause => {
        if (!signal.aborted) fail(cause, "보고서 목록을 불러오지 못했어요.");
        return null;
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      }),
  [fail, month]);

  useEffect(() => {
    const controller = new AbortController();
    scope.current = controller;
    void fetchOverview(controller.signal);
    return () => controller.abort();
  }, [fetchOverview]);

  function load(signal: AbortSignal) {
    setLoading(true);
    setOverview(null);
    setPreview(null);
    setError("");
    return fetchOverview(signal);
  }

  async function run(operation: (signal: AbortSignal) => Promise<void>, fallback: string) {
    const signal = scope.current?.signal;
    if (!signal || signal.aborted || action.current) return;
    action.current = true;
    setBusy(true);
    setError("");
    try {
      await operation(signal);
    } catch (cause) {
      if (!signal.aborted) fail(cause, fallback);
    } finally {
      action.current = false;
      if (!signal.aborted) {
        setBusy(false);
        setProgress(null);
      }
    }
  }

  function generate(userId: string, sec: Section, signal: AbortSignal) {
    return api<Report>(mode === "basic" ? "/admin/reports/basic" : "/admin/reports/generate", {
      method: "POST", signal, cache: "no-store",
      body: JSON.stringify({ user_id: userId, period_type: tab, period_start: sec.period_start, force: false,
        ...(options && { template: selectedTemplate }) }),
    });
  }

  function confirmTransfer() {
    return !options || mode === "basic" || ask(
      `${reportProvider(options.provider)} 서버로 ${transferContents}을 전송해 보고서를 만들까요?`);
  }

  async function generateAll(sec: Section) {
    if (!canGenerate || !ov || action.current) return;
    const targets = options ? ov.users.filter(user => !sec.reports[user.user_id]) : ov.users;
    if (!targets.length || !await confirmTransfer()) return;
    void run(async signal => {
      let failed = 0;
      setPreview(null);
      setProgress({ start: sec.period_start, done: 0, total: targets.length });
      for (const [index, user] of targets.entries()) {
        if (signal.aborted) return;
        try {
          await generate(user.user_id, sec, signal);
        } catch (cause) {
          if (signal.aborted) return;
          if (denied(cause)) throw cause;
          failed++;
        }
        if (signal.aborted) return;
        setProgress({ start: sec.period_start, done: index + 1, total: targets.length });
      }
      if (await load(signal) && failed) setError(`${failed}명 보고서를 만들지 못했어요. 개별 보고서로 다시 시도해 주세요.`);
    }, "보고서를 만들지 못했어요.");
  }

  async function openPreview(userId: string, userName: string, sec: Section, trigger: HTMLButtonElement) {
    const cell = sec.reports[userId];
    if (action.current || (!cell && (!canGenerate || !await confirmTransfer()))) return;
    opener.current = trigger;
    setPreview(null);
    void run(async signal => {
      const report = cell
        ? await api<Report>("/admin/reports/" + encodeURIComponent(cell.report_id), { signal, cache: "no-store" })
        : await generate(userId, sec, signal);
      if (signal.aborted) return;
      if (!cell) {
        const current = await fetchOverview(signal);
        if (!current || signal.aborted) {
          if (!signal.aborted) setOverview(null);
          return;
        }
        const sections = tab === "weekly" ? current.weeks : [current.monthly];
        const saved = sections.find(section => section.period_start === sec.period_start)?.reports[userId];
        if (saved?.report_id !== report.id) {
          fail({ status: 404 }, "");
          return;
        }
      }
      setPreview({ report, userName });
    }, "보고서를 열지 못했어요.");
  }

  function download(path: string, name: string) {
    void run(signal => downloadFile(path, name, signal), "파일을 다운로드하지 못했어요.");
  }

  return <>
    {dialog}
    <div className="grid min-w-0 gap-3">
      <div className="grid w-fit grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="group" aria-label="보고서 기간">
        {(["weekly", "monthly"] as const).map(period => <Button key={period} type="button"
          aria-pressed={tab === period} variant="ghost" disabled={busy}
          className="px-4 text-body aria-pressed:bg-card aria-pressed:text-accent-foreground"
          onClick={() => { setPreview(null); setTab(period); }}>
          {period === "weekly" ? "주간" : "월간"}
        </Button>)}
      </div>
      {options ? <div className="grid min-w-0 gap-2 rounded-xl bg-muted/60 p-3 sm:p-4">
        <p className="text-t6 font-semibold">새 보고서 설정</p>
        <div className={row} role="group" aria-label="보고서 생성 방식">
          <Button type="button" variant={mode === "basic" ? "secondary" : "outline"} aria-pressed={mode === "basic"}
            disabled={busy} onClick={() => setMethod("basic")}>기본 보고서</Button>
          <Button type="button" variant={mode === "ai" ? "secondary" : "outline"} aria-pressed={mode === "ai"}
            disabled={busy || !aiReady} onClick={() => setMethod("ai")}>AI 보고서</Button>
        </div>
        <p className={text}>기본 보고서는 이 앱에서 만들며 외부 AI 서버로 데이터를 보내지 않아요.</p>
        <p className={text}>{aiReady
          ? `AI 생성을 실행하면 ${reportProvider(options.provider)} 서버에 ${transferContents}을 전송해요. 사용자 표시 이름은 별도로 보내지 않아요.`
          : options.allow_report_data ? "AI 모델과 연결 설정을 확인해 주세요." : "설치 설정에서 AI 서버로 업무 데이터 전송을 허용하지 않았어요."}</p>
        <div className={row}>
          <Label htmlFor="admin-report-template">보고서 템플릿</Label>
          <FieldSelect id="admin-report-template" className="h-10 max-w-full" disabled={busy}
            value={selectedTemplate} onValueChange={nextValue => setTemplate(nextValue === "brief" ? "brief" : "standard")}>
            <Choice value="standard">표준</Choice>
            <Choice value="brief">요약</Choice>
          </FieldSelect>
        </div>
        <p className={text}>{reportSchedule(options)}</p>
        <p className={text}>선택한 방식과 템플릿은 새 보고서에만 적용돼요. 이미 생성된 보고서는 그대로 사용해요.</p>
      </div> : <p className={text}>{canGenerate
        ? "자동 생성: 매주 일요일 18시(주간), 매월 말일 21시(월간). 이미 생성된 보고서는 다시 만들지 않아요."
        : "AI 생성은 사용할 수 없지만 이전 보고서는 계속 볼 수 있어요."}</p>}
    </div>
    {!preview && error && <Alert variant="destructive" className="grid gap-2">
      <p>{error}</p>
      {!ov && <Button type="button" variant="outline" className="justify-self-start" disabled={busy}
        onClick={() => { if (scope.current) void load(scope.current.signal); }}>다시 시도</Button>}
    </Alert>}
    {loading && <p role="status" className={text}>보고서를 불러오는 중…</p>}
    {progress && <p role="status" className={text}>보고서 생성 {progress.done}/{progress.total}</p>}
    {preview && <WorkspaceDialog title="보고서 미리보기" close={() => setPreview(null)} busy={busy} returnTo={opener}>
      <div className="grid min-w-0 gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid min-w-0 gap-1">
            <h3 tabIndex={-1} data-initial-focus className="text-t5 font-semibold [overflow-wrap:anywhere]">
              {preview.userName}
            </h3>
            <p className={text + " tabular-nums"}>
              <time dateTime={preview.report.period_start}>{preview.report.period_start}</time>
              {" ~ "}
              <time dateTime={preview.report.period_end}>{preview.report.period_end}</time>
            </p>
            <p className={text + " [overflow-wrap:anywhere]"}>모델 {preview.report.model} · {fmtDateTime(preview.report.generated_at)}</p>
          </div>
          {preview.report.has_docx && <Button type="button" variant="outline" disabled={busy}
            onClick={() => download("/admin/reports/" + encodeURIComponent(preview.report.id) + "/download.docx",
              `${preview.userName}_${preview.report.period_start}.docx`)}>DOCX 다운로드</Button>}
        </div>
        {error && <Alert variant="destructive">{error}</Alert>}
        <ScrollArea className="min-w-0 border-t border-line [&>[data-slot=scroll-area-viewport]]:max-h-[min(52dvh,32rem)] [&>[data-slot=scroll-area-viewport]>div]:block!">
          <p className="whitespace-pre-wrap pt-4 pr-3 text-sm leading-relaxed text-body [overflow-wrap:anywhere]">{preview.report.content_md}</p>
        </ScrollArea>
      </div>
    </WorkspaceDialog>}
    {ov && (!ov.users.length
      ? <EmptyList icon={UsersRound} message="표시할 사용자가 없어요." />
      : tab === "weekly" && !ov.weeks.length
      ? <EmptyList icon={CalendarDays} message="이 달에 시작하는 주가 없어요." />
      : (tab === "weekly" ? ov.weeks : [ov.monthly]).map(sec => {
        const title = monthLabel(ov.month) + " " + (tab === "weekly" ? sec.label || "주간" : "월간");
        const total = ov.users.length;
        const made = ov.users.filter(user => sec.reports[user.user_id]).length;
        const hasDocx = ov.users.some(user => sec.reports[user.user_id]?.has_docx);
        return <section key={sec.period_start} className="grid min-w-0 gap-3 border-t pt-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="grid gap-1">
            <h3 className="text-t5 font-semibold">{title}</h3>
            <span className={text}>{sec.period_start} ~ {sec.period_end}</span>
            </div>
            <Badge variant="secondary" className="tabular-nums">생성 {made}/{total}</Badge>
          </div>
          <div className={row}>
            {canGenerate && <Button type="button" disabled={busy || (!!options && made === total)} onClick={() => void generateAll(sec)}>
              {progress?.start === sec.period_start ? `생성 중… ${progress.done}/${progress.total}` : "전체 생성"}
            </Button>}
            <Button type="button" variant="outline" disabled={busy || !hasDocx} onClick={() => download(
              "/admin/reports/download-bulk?" + new URLSearchParams({ period_type: tab, period_start: sec.period_start }),
              `${tab}_reports_${sec.period_start}.zip`,
            )}>ZIP 다운로드</Button>
          </div>
          <div className="divide-y overflow-hidden rounded-xl border">
            {ov.users.map(user => {
              const cell = sec.reports[user.user_id];
              return <div key={user.user_id} role="group" aria-label={user.display_name}
                className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="grid min-w-0 gap-1">
                  <p className="font-semibold [overflow-wrap:anywhere]">{user.display_name}</p>
                  <p className={text}>{cell ? `생성됨 · ${fmtDateTime(cell.generated_at)} · ${cell.model}` : "미생성"}</p>
                </div>
                <div className={row}>
                  {(cell || canGenerate) && <Button type="button" variant="outline" disabled={busy}
                    aria-haspopup="dialog" onClick={event => void openPreview(user.user_id, user.display_name, sec, event.currentTarget)}>
                    {cell ? "보기" : "생성"}
                  </Button>}
                  {cell?.has_docx && <Button type="button" variant="outline" disabled={busy}
                    onClick={() => download("/admin/reports/" + encodeURIComponent(cell.report_id) + "/download.docx",
                      `${user.display_name}_${sec.period_start}.docx`)}>DOCX</Button>}
                </div>
              </div>;
            })}
          </div>
        </section>;
      }))}
  </>;
}
