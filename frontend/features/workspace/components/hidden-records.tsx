import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { EyeOff } from "lucide-react";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Button } from "@/components/ui/button";
import { ListProblem } from "@/features/workspace/components/list-problem";
import { useSpaceList } from "@/hooks/use-space-list";
import { errorText } from "@/features/workspace/lib/error-text";
import { kinds, recordKey, type RecordRef } from "@/features/workspace/lib/record";
import { api } from "@/lib/api";

export function HiddenAction({ base, record, hidden, after }: {
  base: string; record: RecordRef; hidden: boolean; after?: () => void;
}) {
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: () => api<void>(base + "/records/" + record.id + "/hidden?" + new URLSearchParams({ kind: record.kind }), {
      method: "PATCH", body: JSON.stringify({ hidden }),
    }),
    onSuccess: async () => {
      const filter = { predicate: ({ queryKey: [key] }: { queryKey: readonly unknown[] }) =>
        typeof key === "string" && (["/records", "/hidden-records", "/overview", "/inbox"].some((part) =>
          key === base + part) || key.startsWith(base + "/search?")) };
      await client.cancelQueries(filter);
      const refreshed = client.resetQueries(filter);
      after?.();
      await refreshed;
    },
  });
  const label = hidden ? "숨기기" : "숨김 해제";
  return <div className="grid gap-2">
    <Button type="button" variant="outline" className="justify-self-start"
      aria-label={(record.title || "제목 없는 기록") + " " + label}
      disabled={change.isPending} onClick={() => change.mutate()}>{label}</Button>
    {change.isError && <p role="alert">{errorText(change.error, "숨김 설정을 바꾸지 못했어요.")}</p>}
  </div>;
}

export function HiddenRecords({ base }: { base: string }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const records = useSpaceList<RecordRef>(base + "/hidden-records", open);
  return <div className="border-t py-4">
    <Button ref={toggle} type="button" variant="outline" aria-haspopup="dialog"
      onClick={() => setOpen(true)}>숨긴 공유 기록 관리</Button>
    {open && <WorkspaceDialog title="숨긴 공유 기록" returnTo={toggle} close={() => setOpen(false)}>
      {records.isError ? <ListProblem message="숨긴 기록을 불러오지 못했어요." retry={() => void records.refetch()} /> :
        records.isPending ? <ListLoading>숨긴 기록을 확인하고 있어요.</ListLoading> :
        records.data.length ? <ul className="m-0 grid list-none gap-2 p-0">
          {records.data.map(record => <li key={recordKey(record)} className="grid gap-2 border-b py-2">
            <p className="break-words">{kinds[record.kind]}: {record.title || "제목 없는 기록"}</p>
            <HiddenAction base={base} record={record} hidden={false} />
          </li>)}
        </ul> : <EmptyList icon={EyeOff} message="숨긴 공유 기록이 없어요." />}
    </WorkspaceDialog>}
  </div>;
}
