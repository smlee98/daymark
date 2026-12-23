import { Bell, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemHeader } from "@/components/ui/item";
import { Pagination, PaginationContent, PaginationItem } from "@/components/ui/pagination";
import { api, type ApiError } from "@/lib/api";
import { markRead, notificationHref, NOTICES_DENIED, NOTICES_READ, type Notice } from "@/features/notification/lib/notifications";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { usePageWindow } from "@/hooks/use-paged";

interface PendingShared {
  status: string;
}

// 유형 필터 칩 (key는 API type 콤마 목록)
const FILTERS: { key: string; label: string }[] = [
  { key: "", label: "전체" },
  { key: "scm_issue_assigned", label: "할당" },
  { key: "scm_mentioned", label: "멘션" },
  { key: "share_received", label: "공유받음" },
  { key: "share_resolved,share_achieved", label: "해결·달성" },
  { key: "share_comment", label: "댓글" },
];

const TYPE_LABEL: Record<string, string> = {
  scm_issue_assigned: "Git 할당",
  scm_mentioned: "Git 멘션",
  share_received: "공유",
  share_resolved: "해결",
  share_achieved: "달성",
  share_comment: "댓글",
};

/** 알림 전체 보기 — 공유받은 미처리 요약(처리는 협업관리) + 유형 필터 + 15개 페이지네이션 + 읽음 관리. */
export default function NotificationsPanel({ onOpenCollab, returnSpace }: { onOpenCollab?: () => void; returnSpace?: string } = {}) {
  const [filter, setFilter] = useState("");
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(0);
  const [pendErr, setPendErr] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    void Promise.all([
      api<PendingShared[]>("/shares/received?kind=issue", options),
      api<PendingShared[]>("/shares/received?kind=goal", options),
    ]).then(([issues, goals]) => {
      if (!controller.signal.aborted) {
        setPending(issues.filter(({ status }) => status === "open" || status === "in_progress").length +
          goals.filter(({ status }) => status === "active").length);
      }
    }).catch((failure: ApiError) => {
      if (!controller.signal.aborted) setPendErr(failure.message);
    });
    return () => controller.abort();
  }, []);

  return <section aria-labelledby="legacy-notifications" className="wm-settings grid min-w-0 gap-4">
    {pending > 0 && <Alert role="note" className="flex flex-wrap items-center gap-2">
      <strong>공유받은 미처리 {pending}건</strong>
      {onOpenCollab && <Button variant="outline" type="button" onClick={onOpenCollab}>협업관리 열기</Button>}
    </Alert>}
    {pendErr && <Alert variant="destructive">{pendErr}</Alert>}
    <h2 id="legacy-notifications" className="text-t4 font-semibold">계정 알림</h2>
    <div className="flex flex-wrap gap-2" role="group" aria-label="알림 유형">
      {FILTERS.map(({ key, label }) => (
        <Button type="button" variant={filter === key ? "secondary" : "outline"} key={key}
          aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</Button>
      ))}
    </div>
    <NotificationList key={filter} filter={filter} readIds={readIds} setReadIds={setReadIds} returnSpace={returnSpace} />
  </section>;
}

function NotificationList({ filter, readIds, setReadIds, returnSpace }: {
  returnSpace?: string;
  filter: string; readIds: Set<string>; setReadIds: React.Dispatch<React.SetStateAction<Set<string>>>;
}) {
  const list = usePageWindow<Notice>(`/me/notifications${filter ? `?type=${encodeURIComponent(filter)}` : ""}`, 15);
  const [busy, setBusy] = useState<string | null>(null);
  const [writeError, setWriteError] = useState("");
  const [denied, setDenied] = useState(false);
  const reload = list.reload;

  useEffect(() => {
    function sync(event: Event) {
      const id = (event as CustomEvent<string | null>).detail;
      if (id) setReadIds(previous => new Set([...previous, id]));
      else void reload();
    }
    const deny = () => setDenied(true);
    window.addEventListener(NOTICES_READ, sync);
    window.addEventListener(NOTICES_DENIED, deny);
    return () => {
      window.removeEventListener(NOTICES_READ, sync);
      window.removeEventListener(NOTICES_DENIED, deny);
    };
  }, [reload, setReadIds]);

  async function read(id?: string) {
    if (busy || (id && readIds.has(id))) return;
    setBusy(id ?? "all");
    setWriteError("");
    try {
      await markRead(id);
    } catch {
      setWriteError("읽음 처리에 실패했어요. 다시 시도해 주세요.");
    } finally {
      setBusy(null);
    }
  }

  if (denied || list.err) return <Alert variant="destructive" className="grid gap-2">
    <p>알림을 확인할 수 없어요.</p>
    <Button type="button" variant="outline" disabled={list.loading}
      onClick={async () => { setWriteError(""); await reload(); setDenied(false); }}>다시 시도</Button>
  </Alert>;
  return <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-st11 text-body">{list.count}{list.exhausted ? "" : "+"}건</p>
        <Button variant="outline" type="button" disabled={!!busy || list.loading} onClick={() => void read()}>모두 읽음</Button>
      </div>
      {writeError && <Alert variant="destructive">{writeError}</Alert>}
      {list.loading && (list.pageItems.length ? <p role="status" className="text-t7 text-body">알림을 불러오고 있어요.</p> : <ListLoading>알림을 불러오고 있어요.</ListLoading>)}
      {!list.err && !list.loading && list.exhausted && !list.pageItems.length && <EmptyList icon={Bell} message="알림이 없습니다." />}
      {!list.err && list.pageItems.length > 0 && <ItemGroup aria-label="계정 알림 목록" className="gap-0 wm-item-rows border-y border-line">
      {list.pageItems.map((n) => {
        const isRead = n.read || readIds.has(n.id);
        const link = notificationHref(n.link, returnSpace);
        return (
          <Item key={n.id} role="listitem" variant={isRead ? "default" : "muted"} className="min-w-0" data-unread={!isRead}>
            <ItemHeader className="flex-wrap items-baseline gap-x-3 gap-y-1 text-st11 text-body">
              <span className="font-semibold [overflow-wrap:anywhere]">{Object.hasOwn(TYPE_LABEL, n.type) ? TYPE_LABEL[n.type] : n.type}{!isRead && " · 읽지 않음"}</span>
              <time dateTime={n.created_at}>{fmtDateTime(n.created_at)}</time>
            </ItemHeader>
            <ItemContent className="min-w-0 basis-full sm:basis-48">
              <h3 className="text-t6 font-semibold [overflow-wrap:anywhere]">{n.title}</h3>
              {n.body && <ItemDescription className="line-clamp-none [overflow-wrap:anywhere]">{n.body}</ItemDescription>}
            </ItemContent>
            {(!isRead || link) && <ItemActions className="flex-wrap">
              {!isRead && <Button variant="outline" type="button" disabled={!!busy}
                aria-label={n.title + " 읽음 처리"} onClick={() => void read(n.id)}>읽음 처리</Button>}
              {link && <Button asChild variant="outline" className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                <a href={link} target="_blank" rel="noopener noreferrer" onClick={() => { if (!isRead) void read(n.id); }}>
                  링크 열기 <ExternalLink size={14} aria-hidden="true" /><span className="sr-only"> (새 탭)</span>
                </a>
              </Button>}
            </ItemActions>}
          </Item>
        );
      })}
      </ItemGroup>}
      {!list.err && (list.page > 1 || (list.hasNext && list.pageItems.length > 0)) && (
        <Pagination aria-label="알림 페이지" className="justify-start">
          <PaginationContent className="flex-wrap gap-2">
            <PaginationItem>
              <Button type="button" variant="outline" disabled={list.loading || list.page <= 1}
                onClick={() => void list.goto(list.page - 1)}>이전</Button>
            </PaginationItem>
            <PaginationItem aria-current="page" className="text-st11 text-body">{list.page}페이지</PaginationItem>
            <PaginationItem>
              <Button type="button" variant="outline" disabled={list.loading || !list.hasNext}
                onClick={() => void list.goto(list.page + 1)}>다음</Button>
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </>;
}
