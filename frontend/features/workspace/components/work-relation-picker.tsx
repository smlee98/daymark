import { useRef, useState } from "react";
import { Link2 } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { LinkActions, LinkCandidates } from "@/components/shared/link-candidates";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Task } from "@/features/task/lib/task";
import { recordKey, workKinds, type RecordItem } from "@/features/workspace/lib/record";
import { workRef, type WorkRef } from "@/features/workspace/lib/work-relations";
import { useSpaceList } from "@/hooks/use-space-list";
import { api } from "@/lib/api";

export function WorkRelationPicker({ base, item, links }: { base: string; item: WorkRef; links?: WorkRef[] }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <Button type="button" variant="outline" size="sm" aria-haspopup="dialog" ref={trigger} onClick={() => setOpen(true)}>
      <Link2 aria-hidden />기존 업무 연결
    </Button>
    {open && <RelationDialog base={base} item={item} links={links} trigger={trigger} close={() => setOpen(false)} />}
  </>;
}

function RelationDialog({ base, item, links, close, trigger }: {
  base: string; item: WorkRef; links?: WorkRef[]; close: () => void; trigger: React.RefObject<HTMLButtonElement | null>;
}) {
  const tasks = useSpaceList<Task>(base + "/tasks", item.kind !== "task");
  const records = useSpaceList<RecordItem>(base + "/records", item.kind !== "issue");
  const wantsTasks = item.kind !== "task";
  const wantsRecords = item.kind !== "issue";
  const pending = (wantsTasks && tasks.isPending) || (wantsRecords && records.isPending);
  const failed = (wantsTasks && tasks.isError) || (wantsRecords && records.isError);
  const [selected, select] = useState("");
  const client = useQueryClient();
  const candidates: WorkRef[] = [
    ...(wantsTasks ? (tasks.data ?? []).map(task => ({ ...task, kind: "task" as const })) : []),
    ...(wantsRecords ? (records.data ?? []).filter(record => item.kind === "task"
      ? ["issue", "summary"].includes(record.kind) : record.kind === "issue") : []),
  ].filter(candidate => !links?.some(link => recordKey(link) === recordKey(candidate)));
  const selection = candidates.find(candidate => recordKey(candidate) === selected);
  const path = item.kind === "task" ? base + "/tasks/" + item.id : base + "/records/" + item.id + "?kind=" + item.kind;
  const connect = useMutation({
    mutationFn: (target: WorkRef) => api(path, {
      method: "PATCH", body: JSON.stringify({ related: [workRef(target)] }),
    }),
    onSuccess: async () => {
      await Promise.all(["/records", "/tasks"].map(suffix => client.invalidateQueries({ queryKey: [base + suffix], exact: true })));
      close();
    },
  });
  return <WorkspaceDialog title="기존 업무 연결" close={close} busy={connect.isPending} returnTo={trigger}>
    {pending ? <ListLoading>업무를 불러오고 있어요.</ListLoading> : failed
      ? <Alert variant="destructive" className="grid gap-2">
        업무를 불러오지 못했어요.
        <Button type="button" variant="outline" className="justify-self-start" onClick={() => {
          if (wantsTasks) void tasks.refetch();
          if (wantsRecords) void records.refetch();
        }}>다시 시도</Button>
      </Alert> : candidates.length
        ? <div className="grid gap-4">
          <LinkCandidates label="연결할 업무 검색" items={candidates.map(candidate => ({
            id: recordKey(candidate), name: workKinds[candidate.kind] + " · " + (candidate.title || "제목 없는 기록"),
          }))} selected={selected} onSelect={select} disabled={connect.isPending} />
          {connect.isError && <Alert variant="destructive">연결하지 못했어요. 업무를 볼 수 있는지 확인한 뒤 다시 시도해 주세요.</Alert>}
          <LinkActions selection={selection ? selection.title || "제목 없는 기록" : undefined} busy={connect.isPending}
            cancel={close} confirm={() => { if (selection) connect.mutate(selection); }} />
        </div> : <EmptyList icon={Link2} message="연결할 수 있는 업무가 없어요." />}
  </WorkspaceDialog>;
}
