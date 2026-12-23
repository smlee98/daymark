import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Bell } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { api, AUTH_CHANGED } from "@/lib/api";
import { markRead, notificationHref, NOTICES_DENIED, NOTICES_READ, type Notice } from "@/features/notification/lib/notifications";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function NotificationBell({ onOpenAll, returnSpace }: { onOpenAll?: () => void; returnSpace?: string } = {}) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Notice[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const region = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  function close() {
    setOpen(false);
    setItems(null);
    setError("");
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let fetching = false;
    async function load() {
      if (fetching) return;
      fetching = true;
      try {
        if (open) {
          const result = await api<{ items: Notice[]; unread: number }>("/me/notifications?limit=15", { signal, cache: "no-store" });
          if (signal.aborted) return;
          setItems(result.items);
          setUnread(result.unread);
          setError("");
        } else {
          const result = await api<{ count: number }>("/me/notifications/unread_count", { signal, cache: "no-store" });
          if (!signal.aborted) setUnread(result.count);
        }
      } catch {
        if (signal.aborted) return;
        setUnread(0);
        setItems(null);
        if (open) setError("알림을 불러오지 못했어요.");
      } finally {
        fetching = false;
      }
    }
    function refresh() {
      controller.abort();
      setRevision(value => value + 1);
    }
    function clear() {
      close();
      setUnread(0);
      refresh();
    }
    function deny() {
      controller.abort();
      setItems(null);
      setUnread(0);
      if (open) setError("알림을 확인할 수 없어요.");
    }
    void load();
    const timer = window.setInterval(load, 30000);
    window.addEventListener(NOTICES_READ, refresh);
    window.addEventListener(NOTICES_DENIED, deny);
    window.addEventListener(AUTH_CHANGED, clear);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener(NOTICES_READ, refresh);
      window.removeEventListener(NOTICES_DENIED, deny);
      window.removeEventListener(AUTH_CHANGED, clear);
    };
  }, [open, revision]);

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!region.current?.contains(event.target as Node)) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      close();
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function read(item?: Notice) {
    if (busy || item?.read) return;
    setBusy(true);
    setError("");
    try {
      await markRead(item?.id);
    } catch {
      setError(previous => previous || "읽음 처리에 실패했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="wm-settings relative" ref={region}>
    <Button ref={trigger} type="button" variant="secondary" className="relative w-10 p-0"
      aria-label={unread ? "알림, 읽지 않음 " + unread + "개" : "알림"} aria-expanded={open}
      aria-controls={open ? id : undefined} onClick={() => open ? close() : setOpen(true)}>
      <Bell size={20} aria-hidden="true" />
      {unread > 0 && <span className="absolute right-0 top-0 min-w-4 rounded-full bg-destructive px-1 text-xs text-background">{unread > 99 ? "99+" : unread}</span>}
    </Button>
    {open && <section id={id} aria-label="최근 알림"
      className="absolute right-0 top-full z-50 grid max-h-[min(65dvh,28rem)] w-[calc(100vw_-_2.5rem)] max-w-sm min-w-0 overflow-y-auto rounded-2xl border bg-background text-foreground">
      <header className="sticky top-0 flex flex-wrap items-center justify-between gap-2 border-b bg-background p-3">
        <h2 className="text-t5 font-semibold">알림</h2>
        <Button type="button" size="sm" variant="outline" disabled={!items || busy || !unread} onClick={() => void read()}>모두 읽음</Button>
      </header>
      {error && <Alert variant="destructive" className="grid gap-2">
        <p>{error}</p>
        {!items && <Button type="button" variant="outline" onClick={() => { setError(""); setRevision(v => v + 1); }}>다시 시도</Button>}
      </Alert>}
      {!error && !items && <p role="status" className="p-3">알림을 불러오고 있어요.</p>}
      {items?.length === 0 && <Empty className="gap-0 px-3 py-4"><EmptyDescription>알림이 없습니다.</EmptyDescription></Empty>}
      {items?.map(item => {
        const href = notificationHref(item.link, returnSpace);
        const content = <>
          <span className="text-t6 font-semibold">{item.title}</span>
          {item.body && <span className="text-st11 font-normal text-body">{item.body}</span>}
          <span className="text-st11 font-normal text-body">{fmtDateTime(item.created_at)}
            {!item.read && " · 읽지 않음"}{href && " · 새 탭에서 열기"}</span>
        </>;
        const cls = "grid h-auto min-w-0 justify-stretch gap-1 whitespace-normal rounded-none border-x-0 border-t-0 border-b p-3 text-left [overflow-wrap:anywhere]";
        return href ? <Button asChild key={item.id} variant={item.read ? "outline" : "secondary"} className={cls}>
          <a href={href} target="_blank" rel="noopener noreferrer" onClick={() => void read(item)}>{content}</a>
        </Button> : <Button key={item.id} type="button" variant={item.read ? "outline" : "secondary"} className={cls}
          onClick={() => void read(item)} disabled={busy || item.read}>{content}</Button>;
      })}
      {onOpenAll && <div className="sticky bottom-0 border-t bg-background p-2">
        <Button type="button" variant="outline" className="w-full" onClick={() => { close(); onOpenAll(); }}>전체 보기</Button>
      </div>}
    </section>}
  </div>;
}
