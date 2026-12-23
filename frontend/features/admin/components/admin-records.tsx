import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { api, type ApiError } from "@/lib/api";
import { FileText } from "lucide-react";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export type AdminRecordProps = { userId: string; onAccessDenied?: () => void };
type Group = { label: string; query?: string };
type RecordRow = { id: string; created_at: string };
type Page<T> = { items: T[]; next_cursor: string | null };
type Props<T extends RecordRow> = AdminRecordProps & {
  endpoint: "issues" | "goals" | "summaries";
  heading: string;
  groups: Group[];
  orderedAscending?: boolean;
  renderItem: (item: T) => ReactNode;
};

export function AdminRecords<T extends RecordRow>(props: Props<T>) {
  return <Records key={props.endpoint + ":" + props.userId} {...props} />;
}

function Records<T extends RecordRow>({ userId, onAccessDenied, endpoint, heading, groups, orderedAscending, renderItem }: Props<T>) {
  const id = useId();
  const [denied, setDenied] = useState(false);
  const [revision, setRevision] = useState(0);
  const retired = useRef(false);

  return (
    <section aria-labelledby={id} className="wm-settings grid min-w-0 gap-3">
      <header className="grid gap-1">
        <h2 id={id} className="text-t4 font-semibold">{heading}</h2>
        <p className="text-st11 text-body">{orderedAscending ? "읽기 전용" : "최신순 · 읽기 전용"}</p>
      </header>
      {denied ? <Alert variant="destructive">이 사용자의 업무를 볼 수 없어요.</Alert> : (
        <div key={revision} className={groups.length > 1 ? "grid min-w-0 items-start gap-4 lg:grid-cols-2" : "grid min-w-0 gap-4"}>
          {groups.map(group => {
            const query = new URLSearchParams({ limit: "20" });
            if (group.query) query.set("status", group.query);
            const path = "/admin/users/" + encodeURIComponent(userId) + "/" + endpoint;
            return <RecordGroup<T> key={group.label} url={path + "?" + query} group={group} orderedAscending={orderedAscending}
              renderItem={renderItem} onDenied={() => {
                if (retired.current) return;
                retired.current = true;
                setDenied(true);
                onAccessDenied?.();
              }} onEmptyContinuation={() => setRevision(value => value + 1)} />;
          })}
        </div>
      )}
    </section>
  );
}

function RecordGroup<T extends RecordRow>({ url, group, orderedAscending, renderItem, onDenied, onEmptyContinuation }: {
  url: string;
  group: Group;
  orderedAscending?: boolean;
  renderItem: Props<T>["renderItem"];
  onDenied: () => void;
  onEmptyContinuation: () => void;
}) {
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const callbacks = useRef({ onDenied, onEmptyContinuation });
  useEffect(() => { callbacks.current = { onDenied, onEmptyContinuation }; }, [onDenied, onEmptyContinuation]);

  const load = useCallback((next: string | null) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    void api<Page<T>>(url + (next ? "&cursor=" + encodeURIComponent(next) : ""), { signal, cache: "no-store" }).then(page => {
      if (signal.aborted) return;
      if (next && page.items.length === 0) {
        // An excluded legacy account can return an empty page instead of a denial.
        callbacks.current.onEmptyContinuation();
        return;
      }
      setItems(previous => next ? [...previous, ...page.items] : page.items);
      setCursor(page.next_cursor);
    }).catch(ex => {
      if (signal.aborted) return;
      if ([401, 403, 404].includes((ex as ApiError)?.status)) callbacks.current.onDenied();
      else setError(true);
    }).finally(() => {
      if (!signal.aborted) {
        request.current = null;
        setPending(false);
      }
    });
  }, [url]);

  useEffect(() => {
    load(null);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [load]);

  const orderedItems = orderedAscending
    ? [...items].sort((a, b) => a.created_at.localeCompare(b.created_at))
    : items;

  return <section aria-label={group.label} className="grid min-w-0 gap-2 border-t pt-4">
    {orderedAscending && <h3 className="flex items-center gap-2 text-t6 font-semibold">{group.label} {!error && <span className="text-st11 text-body">{items.length}{cursor ? "+" : ""}</span>}</h3>}
    {pending && <ListLoading>불러오는 중이에요.</ListLoading>}
    {!pending && !error && items.length === 0 && <EmptyList icon={FileText} message="기록이 없어요." />}
    {error && <Alert variant="destructive">목록을 불러오지 못했어요.</Alert>}
    {orderedItems.map(item => <div key={item.id}>{renderItem(item)}</div>)}
    {(error || cursor) && (
      <Button type="button" variant="outline" className="justify-self-start" disabled={pending}
        onClick={() => {
          setPending(true);
          setError(false);
          load(cursor);
        }}>{error ? "다시 시도" : "더 보기"}</Button>
    )}
  </section>;
}

export function AdminRecordRow({ title, meta, children }: { title: string; meta: ReactNode; children?: ReactNode }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return <article className="flex min-w-0 items-center justify-between gap-3 border-t border-line py-3">
    <div className="grid min-w-0 gap-1">
      <h4 className="text-sm font-semibold [overflow-wrap:anywhere]">{title}</h4>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-t7 text-body">{meta}</div>
    </div>
    <Button ref={trigger} type="button" variant="outline" size="sm" aria-label={title + " 상세 보기"}
      aria-haspopup="dialog" onClick={() => setOpen(true)}>상세 보기</Button>
    {open && <WorkspaceDialog title="업무 상세" close={() => setOpen(false)} returnTo={trigger}>
      <div className="grid min-w-0 gap-4">
        <div className="grid min-w-0 gap-1">
          <h3 tabIndex={-1} data-initial-focus className="text-t5 font-semibold [overflow-wrap:anywhere]">{title}</h3>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-t7 text-body">{meta}</div>
        </div>
        {children ? <ScrollArea className="min-w-0 border-t border-line [&>[data-slot=scroll-area-viewport]]:max-h-[min(52dvh,32rem)] [&>[data-slot=scroll-area-viewport]>div]:block!">
          <div className="grid gap-3 whitespace-pre-wrap pt-4 pr-3 text-sm leading-relaxed text-body [overflow-wrap:anywhere]">{children}</div>
        </ScrollArea> : <EmptyList icon={FileText} message="상세 내용이 없어요." />}
      </div>
    </WorkspaceDialog>}
  </article>;
}
