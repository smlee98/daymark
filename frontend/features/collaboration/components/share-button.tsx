import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useEffect, useId, useRef, useState } from "react";
import { UsersRound } from "lucide-react";
import { api } from "@/lib/api";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Item = { kind: string; itemId: string };
type Recipient = { share_id: string; user_id: string; display_name: string };
type User = { id: string; display_name: string };

export default function ShareButton(props: Item) {
  return <ShareControl key={props.kind + ":" + props.itemId} {...props} />;
}

function ShareControl(props: Item) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline">
        <UsersRound size={16} aria-hidden="true" />공유
      </Button>
    </DialogTrigger>
    {open && <ShareDialog {...props} busy={busy} setBusy={setBusy} close={() => setOpen(false)} />}
  </Dialog>;
}

function ShareDialog({ kind, itemId, busy, setBusy, close }: Item & {
  busy: boolean; setBusy: (value: boolean) => void; close: () => void;
}) {
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<User[]>();
  const [recipients, setRecipients] = useState<Recipient[]>();
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void api<Recipient[]>("/shares?" + new URLSearchParams({ kind, item_id: itemId }), {
      signal: controller.signal, cache: "no-store",
    }).then(rows => { if (!controller.signal.aborted) setRecipients(rows); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [kind, itemId, revision]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api<User[]>("/users/search?" + new URLSearchParams({ q: query.trim() }), {
        signal: controller.signal, cache: "no-store",
      }).then(rows => { if (!controller.signal.aborted) setUsers(rows); })
        .catch(() => { if (!controller.signal.aborted) setSearchFailed(true); });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, revision]);

  function retry() {
    setFailed(false);
    setSearchFailed(false);
    setRevision(value => value + 1);
  }

  async function change(target: User | Recipient) {
    if (busy || !recipients) return;
    setBusy(true);
    setMessage("");
    try {
      if ("share_id" in target) {
        await api("/shares/" + encodeURIComponent(target.share_id), { method: "DELETE" });
        setRecipients(recipients.filter(row => row.share_id !== target.share_id));
        setMessage("공유를 해제했어요.");
      } else {
        setRecipients(await api<Recipient[]>("/shares", {
          method: "POST", body: JSON.stringify({ kind, item_id: itemId, recipient_id: target.id }),
        }));
        setMessage("공유했어요.");
      }
    } catch {
      setMessage("변경 결과를 확인하지 못했어요. 공유 대상을 다시 확인해 주세요.");
      setRecipients(undefined);
      retry();
    } finally {
      setBusy(false);
    }
  }

  const shared = new Set(recipients?.map(row => row.user_id));
  return <DialogContent showCloseButton={false} className="max-h-[85dvh] overflow-y-auto sm:max-w-md"
    onOpenAutoFocus={event => { event.preventDefault(); search.current?.focus(); }}>
      <DialogHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <DialogTitle>공유 대상 관리</DialogTitle>
          <DialogDescription className="mt-1">이 기록을 볼 사용자를 선택하세요.</DialogDescription>
        </div>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>닫기</Button>
      </DialogHeader>
      {recipients?.length ? <ul aria-label="현재 공유 대상" className="m-0 grid list-none gap-2 p-0">
        {recipients.map(row => <li key={row.share_id} className="flex min-w-0 items-center justify-between gap-2">
          <span className="break-words">{row.display_name}</span>
          <Button type="button" variant="outline" aria-label={row.display_name + " 공유 해제"}
            disabled={busy} onClick={() => change(row)}>공유 해제</Button>
        </li>)}
      </ul> : recipients && <Empty className="gap-0 px-3 py-4"><EmptyDescription>아직 공유한 사람이 없어요.</EmptyDescription></Empty>}
      <Label htmlFor={id + "-search"}>사용자 이름 검색</Label>
      <Input ref={search} id={id + "-search"} value={query} onChange={e => { setUsers(undefined); setSearchFailed(false); setQuery(e.target.value); }} />
      {message && <p role="status" className="text-st11 text-body">{message}</p>}
      {failed || searchFailed ? <Alert variant="destructive" className="grid gap-2">
        공유 대상을 불러오지 못했어요.
        <Button type="button" variant="outline" onClick={retry}>다시 시도</Button>
      </Alert> : !users || !recipients ? <p role="status">확인하고 있어요.</p> :
        !users.length ? <Empty className="gap-0 px-3 py-4"><EmptyDescription>검색 결과가 없어요.</EmptyDescription></Empty> :
        <ul aria-label="사용자 검색 결과" className="m-0 grid max-h-60 list-none overflow-y-auto p-0">
          {users.map(user => <li key={user.id} className="flex min-w-0 items-center justify-between gap-2 border-t py-2">
            <span className="break-words">{user.display_name}</span>
            {shared.has(user.id) ? <span className="shrink-0 text-st11 text-body">공유 중</span> :
              <Button type="button" disabled={busy} aria-label={user.display_name + "에게 공유"}
                onClick={() => change(user)}>공유</Button>}
          </li>)}
        </ul>}
  </DialogContent>;
}
