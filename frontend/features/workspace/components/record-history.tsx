import { Bell, MessageCircle, Star } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupTextarea } from "@/components/ui/input-group";
import { errorText } from "@/features/workspace/lib/error-text";
import type { History, RecordItem } from "@/features/workspace/lib/record";
import { api } from "@/lib/api";

const emptyHistory: History = { comments: [], favorite: false, notifications: [] };

const historyDate = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short",
});

function HistoryTime({ value }: { value: string }) {
  const date = new Date(value);
  return <time dateTime={value}>{Number.isNaN(date.getTime()) ? value : historyDate.format(date)}</time>;
}

export function RecordHistory({ record, path, userId, readOnly, refresh, ask }: {
  record: RecordItem; path: string; userId: string; readOnly: boolean; refresh: () => Promise<void>;
  ask: (message: string) => Promise<boolean>;
}) {
  const id = useId();
  const { comments, notifications, favorite, recipient_name } = record.history ?? emptyHistory;
  const [body, setBody] = useState("");
  const [panel, setPanel] = useState<"댓글" | "내 알림" | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const notices = useRef<HTMLUListElement>(null);
  const mutation = useMutation({
    mutationFn: (action: { route: string; method: string; body?: object }) =>
      api<void>(path + "/" + record.id + action.route + "?kind=" + record.kind, {
        method: action.method, body: action.body ? JSON.stringify(action.body) : undefined,
      }),
    onSuccess: async (_, action) => {
      if (action.route === "/comments") setBody("");
      await refresh();
      if (action.route.startsWith("/comments")) editor.current?.focus();
      if (action.route.startsWith("/notifications/")) notices.current?.focus();
    },
  });
  const busy = mutation.isPending;
  const error = mutation.isError && <Alert variant="destructive">{errorText(mutation.error, "변경 사항을 저장하지 못했어요.")}</Alert>;
  function show(next: typeof panel) {
    mutation.reset();
    setPanel(next);
  }
  return <>
    {record.mine && !!record.recipients?.length
      ? <p className="basis-full text-st11 text-body [overflow-wrap:anywhere]">지정 사용자: {record.recipients.map((user) => user.name).join(", ")}</p>
      : recipient_name && <p className="basis-full text-st11 text-body [overflow-wrap:anywhere]">지정 사용자: {recipient_name}</p>}
    {!readOnly && <Button type="button" variant="ghost" size="sm" aria-pressed={favorite}
      className="text-body aria-pressed:text-primary" disabled={busy}
      onClick={() => mutation.mutate({ route: "/favorite", method: "PUT", body: { favorite: !favorite } })}>
      <Star aria-hidden fill={favorite ? "currentColor" : "none"} />
      {favorite ? "즐겨찾기 해제" : "즐겨찾기 추가"}
    </Button>}
    {readOnly && favorite && <span className="text-st11 text-body">내 즐겨찾기</span>}
    {(!readOnly || comments.length > 0) && <Button type="button" variant="ghost" size="sm" className="text-body"
      aria-haspopup="dialog" disabled={busy} onClick={() => show("댓글")}>
      <MessageCircle aria-hidden />댓글 {comments.length}개
    </Button>}
    {notifications.length > 0 && <Button type="button" variant="ghost" size="sm" className="text-body"
      aria-haspopup="dialog" disabled={busy} onClick={() => show("내 알림")}>
      <Bell aria-hidden />내 알림 {notifications.length}개
    </Button>}
    {panel ? <WorkspaceDialog title={panel} close={() => show(null)} busy={busy}>
      <div className="grid min-w-0 gap-4">
        <p className="text-st10 font-semibold">{record.title || "제목 없는 기록"}</p>
        {panel === "댓글" ? <>
          {comments.length > 0 && <ul aria-label="댓글" className="grid min-w-0 divide-y text-t6">
            {comments.map(comment => <li key={comment.id} className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-2 text-t7 text-muted-foreground">
                <span className="font-semibold text-body">{comment.author_name || "이름 없는 계정"}</span>
                <HistoryTime value={comment.created_at} />
                {!readOnly && comment.author_id === userId && <Button type="button" variant="ghost" size="sm"
                  className="ml-auto" disabled={busy} onClick={async () => {
                    if (await ask("이 댓글을 삭제할까요? 삭제한 댓글은 복구할 수 없어요.")) {
                      mutation.mutate({ route: "/comments/" + comment.id, method: "DELETE" });
                    }
                  }}>내 댓글 삭제</Button>}
              </div>
              <p className="whitespace-pre-wrap text-body">{comment.body}</p>
            </li>)}
          </ul>}
          {!readOnly && <form aria-label="새 댓글" className="grid min-w-0 gap-2 border-t pt-4" onSubmit={event => {
            event.preventDefault();
            if (body.trim() && !busy) mutation.mutate({ route: "/comments", method: "POST", body: { body: body.trim() } });
          }}>
            <Field className="min-w-0 gap-2">
              <FieldLabel htmlFor={id}>댓글 내용</FieldLabel>
              <InputGroup>
                <InputGroupTextarea ref={editor} id={id} data-initial-focus rows={3} maxLength={2000} value={body} required
                  className="min-h-24 resize-y" readOnly={busy} placeholder="댓글을 입력하세요"
                  onChange={event => setBody(event.target.value)} />
                <InputGroupAddon align="block-end" className="justify-between">
                  <span className="text-t7 tabular-nums">{body.length} / 2,000</span>
                  <Button type="submit" size="sm" aria-busy={busy && mutation.variables?.method === "POST"}
                    disabled={busy || !body.trim()}>댓글 작성</Button>
                </InputGroupAddon>
              </InputGroup>
              {error}
            </Field>
          </form>}
        </> : <>
          <ul ref={notices} tabIndex={-1} aria-label="내 알림" className="grid min-w-0 divide-y text-t6 outline-none">
            {notifications.map(notice => <li key={notice.id} className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
              <p className="font-semibold">{notice.title}</p>
              <p className="text-t7 text-muted-foreground">{notice.read ? "읽음" : "읽지 않음"} · <HistoryTime value={notice.created_at} /></p>
              {notice.body && <p className="whitespace-pre-wrap text-body">{notice.body}</p>}
              {!readOnly && !notice.read && <Button type="button" variant="outline" size="sm" className="mt-2 justify-self-end"
                disabled={busy} onClick={() => mutation.mutate({ route: "/notifications/" + notice.id + "/read", method: "PATCH" })}>읽음 처리</Button>}
            </li>)}
          </ul>
          {error}
        </>}
      </div>
    </WorkspaceDialog> : error}
  </>;
}
