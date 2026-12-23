import { useRef, useState } from "react";
import { ClipboardList } from "lucide-react";

import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { todayISO } from "@/features/calendar/lib/schedule-date";
import type { Task } from "@/features/task/lib/task";
import { recordKey, workKinds, type RecordItem } from "@/features/workspace/lib/record";
import type { WorkRef } from "@/features/workspace/lib/work-relations";
import { useSpaceList } from "@/hooks/use-space-list";
import { fmtDateTime } from "@/lib/date/format-date-time";

export const JOURNAL_IMPORT_LIMIT = 30;

export function JournalImport({ base, projectId, imported, onImport, disabled }: {
  base: string; projectId?: string; imported: WorkRef[]; onImport: (items: WorkRef[]) => boolean; disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <Button type="button" variant="outline" size="sm" aria-haspopup="dialog" className="w-fit" ref={trigger}
      disabled={disabled} onClick={() => setOpen(true)}>오늘 완료한 업무 불러오기</Button>
    {open && <ImportDialog base={base} projectId={projectId} imported={imported} close={() => setOpen(false)} onImport={onImport} trigger={trigger} />}
  </>;
}

function ImportDialog({ base, projectId, imported, onImport, trigger, close }: {
  base: string; projectId?: string; imported: WorkRef[]; onImport: (items: WorkRef[]) => boolean; close: () => void;
  trigger: React.RefObject<HTMLButtonElement | null>;
}) {
  const tasks = useSpaceList<Task>(base + "/tasks");
  const records = useSpaceList<RecordItem>(base + "/records");
  const [selected, select] = useState<string[]>([]);
  const [error, setError] = useState(false);
  const today = todayISO();
  const completed = ({ completed_at }: { completed_at?: string | null }) =>
    !!completed_at && fmtDateTime(completed_at).slice(0, 10) === today;
  const items: WorkRef[] = [
    ...(tasks.data ?? []).filter(task => task.mine && task.done && completed(task)).map(task => ({ ...task, kind: "task" as const })),
    ...(records.data ?? []).filter(record => record.mine && record.kind === "issue" && record.status === "resolved" && completed(record)),
  ].filter(item => (!projectId || item.collection_id === projectId) && !imported.some(previous => recordKey(previous) === recordKey(item)));
  const picks = items.filter(item => selected.includes(recordKey(item)));
  return <WorkspaceDialog title="오늘 완료한 업무 불러오기" close={close} returnTo={trigger}>
    {tasks.isPending || records.isPending ? <ListLoading>완료한 업무를 불러오고 있어요.</ListLoading> :
      tasks.isError || records.isError ? <Alert variant="destructive" className="grid gap-2">
        업무를 불러오지 못했어요.
        <Button type="button" variant="outline" className="justify-self-start"
          onClick={() => { void tasks.refetch(); void records.refetch(); }}>다시 시도</Button>
      </Alert> : !items.length ? <EmptyList icon={ClipboardList} message={imported.length ? "더 불러올 업무가 없어요." : "오늘 완료한 내 할 일이나 해결한 이슈가 없어요."} /> :
        <div className="grid gap-4">
          <p className="text-st11 text-body">선택한 업무의 제목만 일지에 넣어요. 저장하기 전에 내용을 편집할 수 있어요.</p>
          <ScrollArea className="[&>[data-slot=scroll-area-viewport]]:max-h-64 [&>[data-slot=scroll-area-viewport]>div]:block!">
            <ul className="divide-y border-y pr-2">
              {items.map(item => {
                const key = recordKey(item);
                return <li key={key}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 py-2 text-st11 [overflow-wrap:anywhere]">
                    <Checkbox checked={selected.includes(key)} className="shrink-0" onCheckedChange={checked => {
                      setError(false);
                      select(previous => checked ? [...previous, key] : previous.filter(value => value !== key));
                    }} />
                    <span className="min-w-0">{workKinds[item.kind]} · {item.title || "제목 없는 기록"}</span>
                  </label>
                </li>;
              })}
            </ul>
          </ScrollArea>
          {error && <Alert variant="destructive">업무는 최대 30건, 본문은 10,000자까지 추가할 수 있어요. 선택을 줄이거나 본문을 편집해 주세요.</Alert>}
          <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
            <Button type="button" variant="outline" onClick={close}>취소</Button>
            <Button type="button" disabled={!picks.length} onClick={() => onImport(picks) ? close() : setError(true)}>
              선택한 업무 불러오기
            </Button>
          </div>
        </div>}
  </WorkspaceDialog>;
}
