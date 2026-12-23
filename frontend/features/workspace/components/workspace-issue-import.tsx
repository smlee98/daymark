import { ScrollArea } from "@/components/ui/scroll-area";
import { Checkbox } from "@/components/ui/checkbox";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { CircleDot, GitBranch } from "lucide-react";
import { EmptyList } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { useId, useRef, useState, type RefObject } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { api, type ApiError } from "@/lib/api";

type Repo = { project_id: string; path: string; name: string };
type Preview = {
  provider: "gitlab" | "github"; snapshot: string; next_page: number | null;
  items: { iid: number; title: string; description: string | null; imported: boolean }[];
};
type Result = { created: number; skipped: number };

export default function WorkspaceIssueImport({ base, name, userId, refreshRecords }: {
  base: string; name: string; userId: string; refreshRecords: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <Button ref={trigger} type="button" variant="outline" aria-haspopup="dialog" aria-expanded={open}
      className="h-11 w-fit sm:h-10" onClick={() => setOpen(true)}>Git 이슈 가져오기</Button>
    {open && <ImportForm base={base} name={name} userId={userId} refreshRecords={refreshRecords}
      trigger={trigger} close={() => setOpen(false)} />}
  </>;
}

function ImportForm({ base, name, userId, refreshRecords, trigger, close }: {
  base: string; name: string; userId: string; refreshRecords: () => Promise<void>;
  trigger: RefObject<HTMLButtonElement | null>; close: () => void;
}) {
  const repoField = useId();
  const [projectId, setProjectId] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const repos = useQuery({
    queryKey: ["git-import-repos", userId, base],
    queryFn: ({ signal }) => api<{ items: Repo[] }>("/me/scm/repos", { signal }),
    refetchOnMount: "always",
    retry: false,
  });
  const preview = useMutation<Preview, ApiError, number>({
    mutationFn: (targetPage) => api(base + "/issue-import/preview", {
      method: "POST", body: JSON.stringify({ project_id: projectId, page: targetPage }),
    }),
  });
  const confirm = useMutation<Result, ApiError, { snapshot: string; iids: number[] }>({
    mutationFn: ({ snapshot, iids }) => api(base + "/issue-import/confirm", {
      method: "POST", body: JSON.stringify({ project_id: projectId, page, snapshot, iids }),
    }),
    onSuccess: async () => {
      preview.reset();
      setSelected([]);
      await refreshRecords();
    },
  });
  const busy = preview.isPending || confirm.isPending;
  const activeRepo = repos.isSuccess ? repos.data.items.find((repo) => repo.project_id === projectId) : undefined;
  const current = activeRepo ? preview.data : undefined;
  const unavailable = [401, 403, 404, 409].includes(confirm.error?.status ?? 0);
  const candidates = current?.items ?? [];

  function review(targetPage: number) {
    setSelected([]);
    setPage(targetPage);
    confirm.reset();
    preview.mutate(targetPage);
  }

  return <WorkspaceDialog title="Git 이슈 가져오기" close={close} returnTo={trigger} busy={confirm.isPending}>
    <div className="grid min-w-0 gap-3">
      <p className="break-words text-st11 text-body">가져올 공간: <strong className="text-foreground">{name}</strong></p>
      <p className="text-st11 text-body">아직 열린 이슈의 제목과 본문을 이 공간에 나만 보는 이슈로 복사해요.
        외부 원본을 바꾸거나 동기화하지 않으며 Git 연결을 해제해도 복사본은 남아요.</p>
      {repos.isFetching && <p role="status" className="text-st11 text-body">등록한 저장소를 불러오는 중이에요.</p>}
      {repos.isError && <Alert variant="destructive">
        저장소를 불러오지 못했어요. Git 연결을 확인해 주세요.
        <Button className="mt-2 block" type="button" variant="outline" onClick={() => void repos.refetch()}>저장소 다시 불러오기</Button>
      </Alert>}
      {repos.isSuccess && repos.data.items.length === 0 && <EmptyList icon={GitBranch}
        message="먼저 형상관리 화면에서 가져올 저장소를 등록해 주세요." />}
      {repos.isSuccess && repos.data.items.length > 0 && <div className="grid min-w-0 gap-2">
        <Label htmlFor={repoField}>가져올 저장소</Label>
        <FieldSelect id={repoField} value={projectId} disabled={busy || repos.isFetching}
          className="min-w-0 max-w-full px-3 text-st11"
          onValueChange={nextValue => {
            setProjectId(nextValue);
            setPage(1);
            setSelected([]);
            preview.reset();
            confirm.reset();
          }}>
          <Choice value="">저장소를 선택해 주세요</Choice>
          {repos.data.items.map((repo) => <Choice key={repo.project_id} value={repo.project_id}>{repo.path || repo.name}</Choice>)}
        </FieldSelect>
        <Button type="button" variant="outline" className="justify-self-start"
          disabled={!activeRepo || busy || repos.isFetching}
          onClick={() => review(1)}>이슈 미리보기</Button>
      </div>}
      {preview.isPending && <p role="status" className="text-st11 text-body">외부 이슈를 불러오는 중이에요.</p>}
      {preview.isError && <Alert variant="destructive">이슈를 불러오지 못했어요. 저장소 접근 권한과 Git 연결을 확인해 주세요.</Alert>}
      {confirm.isError && <Alert variant="destructive">
        {confirm.error.status === 409 ? "미리보기 이후 원본 또는 연결이 바뀌었어요. 다시 미리보기 해 주세요."
          : unavailable ? "가져올 권한을 확인하지 못했어요. 공간과 저장소 접근 권한을 확인한 뒤 다시 미리보기 해 주세요."
          : "이슈를 가져오지 못했어요. 다시 시도해 주세요."}
      </Alert>}
      {confirm.isSuccess && <p role="status" className="text-st11">새 이슈 {confirm.data.created}건을 가져왔어요. 건너뜀 {confirm.data.skipped}건.</p>}
      {current && !unavailable && <div className="grid min-w-0 gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-st11">
          <p className="break-all font-semibold">{current.provider === "gitlab" ? "GitLab" : "GitHub"} · {activeRepo?.path || activeRepo?.name} · {page}페이지</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={page <= 1 || busy} onClick={() => review(page - 1)}>이전 페이지</Button>
            <Button type="button" variant="outline" disabled={current.next_page === null || busy}
              onClick={() => { if (current.next_page !== null) review(current.next_page); }}>다음 페이지</Button>
          </div>
        </div>
        {candidates.length > 0 && <p role="status" className="text-st11 text-body">
          선택 {selected.length}건 · 이미 가져온 이슈 {candidates.filter((issue) => issue.imported).length}건
        </p>}
        {candidates.length ? <ul aria-label="가져올 이슈 미리보기" className="m-0 grid min-w-0 list-none divide-y border-y p-0">
          {candidates.map((issue) => <li key={issue.iid} className="grid min-w-0 gap-1 py-2">
            <Label className="flex min-h-11 min-w-0 items-center gap-2 text-st11">
              <Checkbox className="size-4 shrink-0" disabled={issue.imported || busy} checked={selected.includes(issue.iid)}
                onCheckedChange={(event) => setSelected((event === true)
                  ? [...selected, issue.iid] : selected.filter((iid) => iid !== issue.iid))} />
              <span className="min-w-0 break-words">#{issue.iid} {issue.title}{issue.imported ? " · 이미 가져옴" : ""}</span>
            </Label>
            {issue.description && <ScrollArea className="min-w-0 pl-6 [&>[data-slot=scroll-area-viewport]]:max-h-36 [&>[data-slot=scroll-area-viewport]>div]:block!">
              <p className="whitespace-pre-wrap pr-3 pb-2 text-st11 text-body [overflow-wrap:anywhere]">{issue.description}</p>
            </ScrollArea>}
          </li>)}
        </ul> : <EmptyList icon={CircleDot} message="열린 이슈가 없어요." />}
        {candidates.length > 0 && <Button type="button" disabled={busy || !selected.length} className="justify-self-start"
          onClick={() => confirm.mutate({ snapshot: current.snapshot, iids: selected })}>
          {confirm.isPending ? "가져오는 중…" : "선택한 이슈 가져오기"}
        </Button>}
      </div>}
    </div>
  </WorkspaceDialog>;
}
