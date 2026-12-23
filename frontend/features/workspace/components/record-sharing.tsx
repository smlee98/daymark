import { Users } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { Choice, FieldSelect } from "@/components/shared/field-select";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { ListProblem } from "@/features/workspace/components/list-problem";
import { errorText } from "@/features/workspace/lib/error-text";
import type { RecordItem } from "@/features/workspace/lib/record";
import { api } from "@/lib/api";

type SharingProps = {
  record: RecordItem;
  refresh: () => Promise<void>;
  ask: (message: string) => Promise<boolean>;
};

export function StopSharing({ record, path, refresh, ask }: SharingProps & { path: string }) {
  const stop = useMutation({
    mutationFn: () => api<void>(path + "/" + record.id + "/share?kind=" + record.kind, { method: "DELETE" }),
    onSuccess: refresh,
  });
  return <>
    <Button type="button" variant="ghost" size="sm" aria-haspopup="dialog"
      aria-label={(record.title || "제목 없는 기록") + " 공유 중지"}
      disabled={stop.isPending} onClick={async () => {
        stop.reset();
        if (await ask("공유를 중지하면 현재 공유 대상 모두가 이 기록을 볼 수 없어요. 기록은 이 공간에 나만 보기로 남아요.")) {
          stop.mutate();
        }
      }}>공유 중지</Button>
    {stop.isError && <Alert variant="destructive">{errorText(stop.error, "공유를 중지하지 못했어요. 다시 시도해 주세요.")}</Alert>}
  </>;
}

type Recipient = { user_id: string; name: string };
type ShareChange = { method: "PUT" | "DELETE"; user: Recipient };

export function RecordRecipients({ record, base, userId, refresh, ask }: SharingProps & { base: string; userId: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const picker = useRef<HTMLButtonElement>(null);
  const members = useQuery({
    queryKey: [base + "/members"], enabled: open,
    queryFn: ({ signal }) => api<(Recipient & { role: string })[]>(base + "/members", { signal, cache: "no-store" }),
  });
  const recipients = record.recipients ?? [];
  const choices = members.isError ? [] : (members.data ?? []).filter((member) =>
    member.user_id !== userId && member.role !== "guest" && !recipients.some((user) => user.user_id === member.user_id));
  const selected = choices.find((user) => user.user_id === target);
  const share = useMutation({
    mutationFn: ({ method, user }: ShareChange) =>
      api<void>(base + "/records/" + record.id + "/recipients/" + user.user_id + "?kind=" + record.kind, { method }),
    onSuccess: async () => {
      setTarget("");
      await refresh();
    },
  });
  async function change({ method, user }: ShareChange) {
    share.reset();
    const message = method === "PUT" ? "이 사용자에게 기록과 기존 댓글 전체가 공개돼요." : "이 사용자는 더 이상 기록이나 댓글을 볼 수 없어요.";
    if (await ask(user.name + " (" + user.user_id + ")\n" + message)) {
      share.mutate({ method, user }, {
        onSettled: () => requestAnimationFrame(() => picker.current?.focus()),
      });
    }
  }
  return <>
    <Button type="button" variant="ghost" size="sm" className="text-body" aria-haspopup="dialog"
      onClick={() => { share.reset(); setOpen(true); }}>
      <Users aria-hidden />공유 대상 관리
    </Button>
    {open && <WorkspaceDialog title="공유 대상 관리" close={() => setOpen(false)} busy={share.isPending}>
      <div className="grid min-w-0 gap-4">
        <p className="text-st10 font-semibold">{record.title || "제목 없는 기록"}</p>
        {recipients.length > 0 && <ul aria-label="현재 공유 대상" className="grid min-w-0 divide-y">
          {recipients.map(user => <li key={user.user_id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 text-t6 text-body">{user.name}</span>
            <Button type="button" variant="outline" size="sm" disabled={share.isPending}
              aria-label={user.name + " 공유 해제"} onClick={() => void change({ method: "DELETE", user })}>
              공유 해제
            </Button>
          </li>)}
        </ul>}
        <Field className="min-w-0 gap-2 border-t pt-4">
          <FieldLabel htmlFor={id}>공유 대상 추가</FieldLabel>
          <FieldSelect ref={picker} id={id} value={target} disabled={share.isPending || !members.isSuccess}
            onValueChange={setTarget}>
            <Choice value="">{members.isPending ? "확인 중…" : choices.length ? "선택해 주세요" : "추가할 구성원이 없어요"}</Choice>
            {choices.map(user => <Choice key={user.user_id} value={user.user_id}>{user.name}</Choice>)}
          </FieldSelect>
          {members.isError && <ListProblem message="구성원을 불러오지 못했어요." retry={() => void members.refetch()} />}
        </Field>
        {share.isError && <Alert variant="destructive">{errorText(share.error, "공유를 변경하지 못했어요.")}</Alert>}
        <Button type="button" className="justify-self-end" disabled={!selected || share.isPending}
          onClick={() => { if (selected) void change({ method: "PUT", user: selected }); }}>
          선택한 사용자와 공유
        </Button>
      </div>
    </WorkspaceDialog>}
  </>;
}
