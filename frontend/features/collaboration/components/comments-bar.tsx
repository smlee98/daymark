import { Empty, EmptyDescription } from "@/components/ui/empty";
import { useEffect, useId, useState } from "react";
import { MessageSquare } from "lucide-react";
import { api } from "@/lib/api";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Item = { kind: "summary" | "issue" | "goal"; itemId: string };
type Comment = { id: string; author_name: string; body: string; created_at: string };

export default function CommentsBar(props: Item) {
  return <Thread key={props.kind + ":" + props.itemId} {...props} />;
}

function Thread({ kind, itemId }: Item) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Comment[]>();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sendError, setSendError] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void api<{ items: Comment[] }>("/comments?" + new URLSearchParams({ kind, item_id: itemId }), {
      signal: controller.signal, cache: "no-store",
    }).then(result => {
      if (!controller.signal.aborted) setItems(result.items);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [open, kind, itemId, revision]);

  function resetLoad() {
    setFailed(false);
    setItems(undefined);
  }

  function refresh() {
    resetLoad();
    setRevision(value => value + 1);
  }

  async function send() {
    if (busy || !body.trim() || !items) return;
    setBusy(true);
    setSendError(false);
    try {
      await api("/comments", {
        method: "POST", body: JSON.stringify({ kind, item_id: itemId, body: body.trim() }),
      });
      setBody("");
    } catch {
      setSendError(true);
    } finally {
      refresh();
      setBusy(false);
    }
  }

  return <>
    <Button type="button" variant="outline" className="justify-self-start" aria-haspopup="dialog"
      onClick={() => { resetLoad(); setSendError(false); setOpen(true); }}>
      <MessageSquare size={16} aria-hidden="true" />댓글 열기
    </Button>
    {open && <WorkspaceDialog title="댓글" busy={busy} close={() => setOpen(false)}>
      <div className="grid min-w-0 gap-4">
        {failed ? <Alert variant="destructive" className="grid gap-2">댓글을 불러오지 못했어요.
          <Button type="button" variant="outline" className="justify-self-start"
            onClick={refresh}>다시 시도</Button>
        </Alert> : !items ? <p role="status" className="text-st11 text-body">댓글을 불러오고 있어요.</p> :
          !items.length ? <Empty className="gap-0 px-3 py-4"><EmptyDescription>아직 댓글이 없어요.</EmptyDescription></Empty> :
            <ul aria-label="댓글 목록" className="grid min-w-0 divide-y">
              {items.map(comment => <li key={comment.id} className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline gap-2 text-st11">
                  <strong className="break-words">{comment.author_name}</strong>
                  <time className="text-body" dateTime={comment.created_at}>{fmtDateTime(comment.created_at)}</time>
                </div>
                <p className="whitespace-pre-wrap break-words text-st10">{comment.body}</p>
              </li>)}
            </ul>}
        <div className="grid min-w-0 gap-2 border-t pt-4">
          <Label htmlFor={id}>댓글 내용</Label>
          <div className="flex min-w-0 items-center gap-2">
            <Input id={id} data-initial-focus className="min-w-0 flex-1" value={body}
              readOnly={busy} placeholder="댓글을 입력하세요" onChange={e => setBody(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }} />
            <Button type="button" aria-busy={busy} disabled={!items || busy || !body.trim()} onClick={send}>댓글 등록</Button>
          </div>
          {sendError && <Alert variant="destructive">댓글 등록을 확인하지 못했어요. 목록을 확인한 뒤 다시 시도해 주세요.</Alert>}
        </div>
      </div>
    </WorkspaceDialog>}
  </>;
}
