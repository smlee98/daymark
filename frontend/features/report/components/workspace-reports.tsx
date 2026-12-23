import { FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ListLoading } from "@/components/shared/list-state";
import { api, downloadFile, type ApiError } from "@/lib/api";

const labels = { summary: "업무 기록", issue: "이슈", goal: "목표", task: "할 일" } as const;
type Kind = keyof typeof labels;
type Counts = { total: number; completed: number };
type SavedReport = { id: string; created_at: string };
type ReportSummary = SavedReport & Counts & { by_kind: Record<Kind, Counts> };
const time = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });

export default function WorkspaceReports({ base }: { base: string }) {
  return <ReportPanel path={base + "/reports"} />;
}

function ReportPanel({ path }: { path: string }) {
  const [summary, setSummary] = useState<ReportSummary>();
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState("");
  const createButton = useRef<HTMLButtonElement>(null);
  const restoreCreateFocus = useRef(false);
  const saved = useQuery({
    queryKey: [path], gcTime: 0, refetchOnMount: "always", retry: false,
    queryFn: ({ signal }) => api<SavedReport[]>(path, { signal, cache: "no-store" }),
  });
  const createReport = useMutation({
    gcTime: 0,
    mutationFn: () => api<ReportSummary>(path, { method: "POST", body: "{}", cache: "no-store" }),
    onMutate: () => { setSummary(undefined); setDownloadError(""); },
    onSuccess: async (report) => {
      setSummary(report);
      await saved.refetch();
    },
  });

  async function download(id: string) {
    setDownloading(id);
    setDownloadError("");
    try {
      await downloadFile(`${path}/${id}/download`, "workspace-report.docx");
    } catch (failure) {
      const status = (failure as ApiError).status;
      setDownloadError(status === 409 || status === 404
        ? "기록이나 열람 권한이 바뀌어 내려받을 수 없어요. 현재 기준으로 보고서를 다시 생성해 주세요."
        : "보고서를 내려받지 못했어요. 다시 시도해 주세요.");
    } finally {
      setDownloading(null);
    }
  }

  const busy = createReport.isPending || downloading !== null;
  const status = (createReport.error as ApiError | null)?.status;
  const empty = saved.isSuccess && saved.data.length === 0;
  useEffect(() => {
    if (busy || !restoreCreateFocus.current) return;
    restoreCreateFocus.current = false;
    if (document.activeElement === document.body) createButton.current?.focus({ preventScroll: true });
  }, [busy]);

  const generate = <Button ref={createButton} type="button" aria-busy={createReport.isPending} disabled={busy}
    onClick={event => {
      restoreCreateFocus.current = document.activeElement === event.currentTarget;
      createReport.mutate();
    }}>보고서 생성</Button>;
  const description = "열람할 수 있는 업무의 제목과 상태를 모아 DOCX로 내려받을 수 있어요.";
  const feedback = <>
    {createReport.isPending && <p role="status" className="text-st11 text-body">보고서를 만들고 있어요.</p>}
    {createReport.isError && <Alert variant="destructive">
      {status === 409 ? "보고서를 만들 수 없어요. 볼 수 있는 업무가 있는지 확인해 주세요."
        : status === 413 ? "볼 수 있는 업무가 1,000건을 넘어 보고서를 만들 수 없어요."
        : "보고서를 만들지 못했어요. 다시 시도해 주세요."}
    </Alert>}
    {summary && <div role="status" className="grid gap-2 border-y border-line py-3 text-st11">
      <p className="font-semibold">보고서를 만들었어요. 전체 {summary.total}건 · 완료 {summary.completed}건</p>
      <dl className="m-0 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(Object.keys(labels) as Kind[]).map(kind => <div key={kind}>
          <dt className="text-body">{labels[kind]}</dt>
          <dd className="m-0 tabular-nums">총 {summary.by_kind[kind].total}건 · 완료 {summary.by_kind[kind].completed}건</dd>
        </div>)}
      </dl>
    </div>}
    {downloadError && <Alert variant="destructive">{downloadError}</Alert>}
  </>;

  return <section aria-label="기본 보고서" className="flex min-w-0 flex-1 flex-col gap-4">
    {empty ? <Empty className="min-h-64">
      <EmptyHeader>
        <EmptyMedia variant="icon" aria-hidden="true"><FileText /></EmptyMedia>
        <EmptyTitle role="status" className="text-t5 font-semibold tracking-normal">생성한 보고서가 없어요.</EmptyTitle>
        <EmptyDescription className="text-st11 text-body">{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {generate}
        {feedback}
      </EmptyContent>
    </Empty> : <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <h2 className="text-t5 font-semibold">내 보고서</h2>
          <p className="text-st11 text-body">{description}</p>
        </div>
        {generate}
      </header>
      {feedback}
      {saved.isPending ? <ListLoading>보고서 목록을 확인하고 있어요.</ListLoading>
        : saved.isError ? <Alert variant="destructive" className="grid gap-2">
          보고서 목록을 불러오지 못했어요.
          <Button type="button" variant="outline" className="justify-self-start"
            disabled={busy} onClick={() => void saved.refetch()}>목록 새로고침</Button>
        </Alert>
          : <ul aria-label="내 보고서" className="m-0 grid min-w-0 list-none divide-y border-y border-line p-0">
            {saved.data.map((report) => <li key={report.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <time className="text-st11 text-body tabular-nums" dateTime={report.created_at}>{time.format(new Date(report.created_at))}</time>
              <Button type="button" variant="outline" disabled={busy}
                onClick={() => void download(report.id)}>DOCX 내려받기</Button>
            </li>)}
          </ul>}
    </>}
  </section>;
}
