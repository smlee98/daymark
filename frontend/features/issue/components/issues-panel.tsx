import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { CircleAlert } from "lucide-react";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Star } from "lucide-react";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ViewFilter } from "@/components/shared/view-filter";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { AccountRecordList, AccountRecordRow } from "@/features/legacy/components/account-record-list";
import { Textarea } from "@/components/ui/textarea";

import { api, type ApiError } from "@/lib/api";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { usePageWindow } from "@/hooks/use-paged";
import CommentsBar from "@/features/collaboration/components/comments-bar";
import GitLinkBar from "@/features/scm/components/git-link-bar";
import LinkBar from "@/features/legacy/components/link-bar";
import Pager from "@/components/shared/pager";
import RepoLinkBar from "@/features/scm/components/repo-link-bar";
import ShareButton from "@/features/collaboration/components/share-button";

interface Issue {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  resolution: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by_name?: string | null;
  favorite?: boolean;
}
interface SharedIssue {
  id: string;
  share_id: string;
  owner_name: string;
  hidden: boolean;
  title: string;
  status: string;
  priority?: string;
  description: string | null;
  resolution: string | null;
  resolved_by_name?: string | null;
  created_at: string;
}
interface Fav { id: string; title: string; status: string; owner_name: string | null; }
interface Counts { open: number; resolved: number; shared: number; }

const STATUS: Record<string, string> = { open: "열림", in_progress: "진행 중", resolved: "해결됨", closed: "종료" };
const PRIORITY: Record<string, string> = { low: "낮음", medium: "보통", high: "높음", critical: "긴급" };

function IssueFields({ title, description, priority, busy, setTitle, setDescription, setPriority, dialogFocus }: {
  title: string; description: string; priority: string; busy: boolean; dialogFocus?: boolean;
  setTitle: (value: string) => void; setDescription: (value: string) => void; setPriority: (value: string) => void;
}) {
  const id = useId();
  return <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
    <FieldGroup className="gap-4">
      <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)]">
        <Field className="min-w-0">
          <FieldLabel htmlFor={id + "-title"}>이슈 제목</FieldLabel>
          <Input id={id + "-title"} autoFocus={!dialogFocus} data-initial-focus={dialogFocus || undefined} required maxLength={300} value={title} onChange={e => setTitle(e.target.value)} />
        </Field>
        <Field className="min-w-0">
          <FieldLabel htmlFor={id + "-priority"}>우선순위</FieldLabel>
          <FieldSelect id={id + "-priority"} value={priority} disabled={busy} onValueChange={nextValue => setPriority(nextValue)}>
            {Object.entries(PRIORITY).map(([key, label]) => <Choice key={key} value={key}>{label}</Choice>)}
          </FieldSelect>
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={id + "-description"}>설명 (선택)</FieldLabel>
        <Textarea id={id + "-description"} rows={5} value={description} onChange={e => setDescription(e.target.value)} />
      </Field>
    </FieldGroup>
  </fieldset>;
}

type View = "open" | "resolved" | "shared";

/** 핵심 이슈 — 토글(미해결/해결/공유받음, 카운트) + 중요(★) 바 + 마스터-디테일. */
export default function IssuesPanel() {
  const [view, setView] = useState<View>("open");
  const [counts, setCounts] = useState<Counts>({ open: 0, resolved: 0, shared: 0 });
  const [favs, setFavs] = useState<Fav[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const sharedRequest = useRef<AbortController>(null);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [action, setAction] = useState<"resolve" | "delete" | null>(null);
  const [actionError, setActionError] = useState("");
  const [resolution, setResolution] = useState("");
  const detail = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const openList = usePageWindow<Issue>(`/issues?status=open,in_progress`, 15, view === "open");
  const doneList = usePageWindow<Issue>(`/issues?status=resolved,closed`, 15, view === "resolved");
  const [shared, setShared] = useState<SharedIssue[]>([]);

  const [selected, setSelected] = useState<Issue | null>(null);
  const [selectedShared, setSelectedShared] = useState<SharedIssue | null>(null);

  // 디테일 수정
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState("");
  const editTrigger = useRef<HTMLButtonElement>(null);
  const [eTitle, setETitle] = useState("");
  const [eDesc, setEDesc] = useState("");
  const [ePrio, setEPrio] = useState("medium");

  const loadCounts = useCallback((signal?: AbortSignal) => {
    return api<Counts>("/issues/counts", { signal }).then(data => {
      if (!signal?.aborted) setCounts(data);
    }, () => { /* counts are optional */ });
  }, []);
  const loadFavs = useCallback((signal?: AbortSignal) => {
    return api<{ items: Fav[] }>("/favorites?kind=issue", { signal }).then(data => {
      if (!signal?.aborted) setFavs(data.items);
    }, () => { /* favorites are optional */ });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadCounts(controller.signal);
    void loadFavs(controller.signal);
    return () => {
      controller.abort();
      sharedRequest.current?.abort();
    };
  }, [loadCounts, loadFavs]);

  async function loadShared(favoriteId?: string) {
    sharedRequest.current?.abort();
    const controller = new AbortController();
    sharedRequest.current = controller;
    const { signal } = controller;
    setSharedLoading(true);
    try {
      const items = await api<SharedIssue[]>("/shares/received?kind=issue", { cache: "no-store", signal });
      if (signal.aborted) return;
      setShared(items);
      const found = favoriteId ? items.find(item => item.id === favoriteId) ?? null : null;
      if (favoriteId) {
        if (found) { setSelectedShared(found); focusDetail(); }
        else setErr("공유가 해제되었거나 숨김 처리된 항목입니다.");
      }
    } catch (ex) {
      if (signal.aborted) return;
      setShared([]);
      setSelectedShared(null);
      setErr((ex as ApiError).message);
    } finally {
      if (!signal.aborted) {
        sharedRequest.current = null;
        setSharedLoading(false);
      }
    }
  }

  function reloadAll() {
    openList.reload(); doneList.reload(); loadCounts(); loadFavs();
    if (view === "shared") loadShared();
  }

  function startEdit() {
    if (!selected) return;
    setETitle(selected.title); setEDesc(selected.description || ""); setEPrio(selected.priority);
    setEditError("");
    setEditing(true);
  }
  async function saveEdit() {
    if (busy || !selected || !eTitle.trim()) return;
    setBusy(true); setEditError("");
    try {
      await api(`/issues/${selected.id}`, { method: "PUT", body: JSON.stringify({ title: eTitle.trim(), description: eDesc || null, priority: ePrio }) });
      setSelected({ ...selected, title: eTitle.trim(), description: eDesc || null, priority: ePrio });
      setEditing(false);
      reloadAll();
    } catch (ex) { setEditError((ex as ApiError).message); }
    finally { setBusy(false); }
  }

  async function toggleFav(kindItemId: string, fav: boolean) {
    try {
      await api("/favorites", { method: "POST", body: JSON.stringify({ kind: "issue", item_id: kindItemId, favorite: fav }) });
      loadFavs();
      openList.reload(); doneList.reload();
      if (selected?.id === kindItemId) setSelected({ ...selected, favorite: fav });
    } catch (ex) { setErr((ex as ApiError).message); }
  }

  async function runAction(fn: () => Promise<void>, notifyError = setErr) {
    if (busy) return;
    setBusy(true); notifyError("");
    try { await fn(); } catch (ex) { notifyError((ex as ApiError).message); }
    finally { setBusy(false); }
  }
  function resolve(id: string) {
    if (!resolution.trim()) return;
    return runAction(async () => {
      await api(`/issues/${id}/resolve`, { method: "POST", body: JSON.stringify({ resolution: resolution.trim() }) });
      clearSelection();
      reloadAll();
    }, setActionError);
  }
  function setStatus(it: Issue, status: string) {
    return runAction(async () => {
      await api(`/issues/${it.id}`, { method: "PUT", body: JSON.stringify({ status }) });
      setSelected({ ...it, status });
      reloadAll();
    });
  }
  function remove(id: string) {
    return runAction(async () => {
      await api(`/issues/${id}`, { method: "DELETE" });
      clearSelection();
      reloadAll();
    }, setActionError);
  }
  function setHidden(shareId: string, hidden: boolean) {
    return runAction(async () => {
      await api(`/shares/${shareId}/hidden`, { method: "PATCH", body: JSON.stringify({ hidden }) });
      clearSelection();
      void loadShared(); void loadCounts();
    });
  }
  function clearSelection() {
    setSelected(null); setSelectedShared(null); setEditing(false); setAction(null); setResolution("");
  }
  function selectView(value: View) {
    clearSelection(); setView(value); setErr("");
    if (value === "shared") {
      if (view !== value) void loadShared();
    } else {
      sharedRequest.current?.abort();
      sharedRequest.current = null;
      setSharedLoading(false);
    }
  }
  function focusDetail() {
    requestAnimationFrame(() => {
      detail.current?.focus({ preventScroll: true });
      detail.current?.scrollIntoView({ block: "nearest" });
    });
  }

  // 중요(★) 칩 클릭 → 해당 뷰로 전환 + 상세 표시(마스터에 로드돼 있으면 그 항목, 아니면 단건 조회)
  async function openFavorite(f: Fav) {
    if (busy) return;
    returnFocus.current = document.activeElement as HTMLElement;
    clearSelection(); setErr("");
    if (f.owner_name) {
      setView("shared");
      await runAction(() => loadShared(f.id));
      return;
    }
    const v: View = ["resolved", "closed"].includes(f.status) ? "resolved" : "open";
    selectView(v);
    const pool = v === "open" ? openList : doneList;
    const inPage = pool.pageItems.find((x) => x.id === f.id);
    if (inPage) { setSelected(inPage); focusDetail(); return; }
    await runAction(async () => {
      const it = await api<Issue>(`/issues/${f.id}`, { cache: "no-store" });
      setSelected({ ...it, favorite: true });
      focusDetail();
    });
  }

  const activeList = view === "open" ? openList : doneList;
  const issue = selected ?? selectedShared;
  const canResolve = issue?.status === "open" || issue?.status === "in_progress";
  const badge = "rounded-lg bg-muted px-2 py-1 text-st11 text-body";
  const startAction = (value: "resolve" | "delete") => {
    setActionError(""); setResolution(""); setAction(value);
  };

  return <section aria-label="핵심 이슈" className="wm-settings grid min-w-0 gap-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-t4 font-semibold">내 이슈</h2>
    </div>
    <ViewFilter label="이슈 상태" value={view} disabled={busy} onValueChange={selectView}
      choices={[["open", `미해결 ${counts.open}`], ["resolved", `해결 ${counts.resolved}`], ["shared", `공유받음 ${counts.shared}`]]} />
    {favs.length > 0 && <div role="group" aria-label="중요 이슈" className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="text-st11 font-semibold">중요</span>
      {favs.map(fav => <Button key={fav.id} variant="outline" type="button" size="sm"
        className="max-w-full" disabled={busy} onClick={() => void openFavorite(fav)}>
        <Star size={14} aria-hidden="true" />
        <span className="min-w-0 truncate">{fav.owner_name ? "공유 · " : ""}{fav.title}</span>
      </Button>)}
    </div>}
    {err && <Alert variant="destructive">{err}</Alert>}
    <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section aria-label="이슈 목록" className="grid min-w-0 gap-2">
        {view === "shared" ? <>
          {sharedLoading ? <ListLoading>공유받은 이슈를 불러오고 있어요.</ListLoading>
            : shared.length === 0 && <EmptyList icon={CircleAlert} message="표시할 공유 이슈가 없어요." />}
          {shared.length > 0 && <AccountRecordList>
            {shared.map(item => <AccountRecordRow key={item.share_id} title={item.title} aria-label={item.title}
              selected={selectedShared?.share_id === item.share_id} disabled={busy}
              metadata={<>
                <span>공유 · {item.owner_name}</span>
                <span>{STATUS[item.status] ?? item.status}</span>
              </>}
              onClick={event => {
                returnFocus.current = event.currentTarget; clearSelection();
                setSelectedShared(item); focusDetail();
              }} />)}
          </AccountRecordList>}
        </> : <>
          {activeList.err ? <Alert variant="destructive" className="grid gap-2">
            <span>이슈 목록을 불러오지 못했어요.</span>
            <Button type="button" variant="outline" className="justify-self-start"
              onClick={() => void activeList.reload()}>다시 시도</Button>
          </Alert> : <>
            {activeList.loading && <ListLoading>이슈를 불러오고 있어요.</ListLoading>}
            {!activeList.loading && activeList.pageItems.length === 0 && <EmptyList icon={CircleAlert} message="표시할 이슈가 없어요." />}
            {activeList.pageItems.length > 0 && <AccountRecordList>
              {activeList.pageItems.map(item => (
                <AccountRecordRow key={item.id} title={item.title} aria-label={item.title}
                  selected={selected?.id === item.id} disabled={busy}
                  metadata={<>
                    <span>{STATUS[item.status] ?? item.status}</span>
                    <span>등록 <time dateTime={item.created_at}>{fmtDateTime(item.created_at)}</time></span>
                  </>}
                  onClick={event => {
                    returnFocus.current = event.currentTarget; clearSelection();
                    setSelected(item); focusDetail();
                  }}
                  action={<Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 aria-pressed:text-accent-foreground"
                    aria-label={item.title + " 중요 표시"} aria-pressed={!!item.favorite} disabled={busy}
                    onClick={() => void toggleFav(item.id, !item.favorite)}>
                    <Star size={16} aria-hidden="true" fill={item.favorite ? "currentColor" : "none"} />
                  </Button>} />
              ))}
            </AccountRecordList>}
            <Pager page={activeList.page} totalPages={activeList.totalPages} hasNext={activeList.hasNext}
              onChange={activeList.goto} />
          </>}
        </>}
      </section>
      <section ref={detail} tabIndex={-1} aria-label="이슈 상세" className="grid min-w-0 scroll-mt-24 gap-4 border-t pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
        {!issue ? <EmptyList icon={CircleAlert} message="목록에서 이슈를 선택하세요." /> : <>
          <header className="grid gap-2 border-b border-line pb-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 className="min-w-0 text-t4 font-semibold [overflow-wrap:anywhere]">{issue.title}</h2>
              <Button type="button" variant="outline" disabled={busy}
                onClick={() => { clearSelection(); returnFocus.current?.focus(); }}>상세 닫기</Button>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {selectedShared && <span className={badge + " [overflow-wrap:anywhere]"}>공유 · {selectedShared.owner_name}</span>}
              <span className={badge}>{STATUS[issue.status] ?? issue.status}</span>
              {issue.priority && <span className={badge}>우선순위 {PRIORITY[issue.priority] ?? issue.priority}</span>}
              {selected && <Button type="button" variant="outline" size="sm" disabled={busy}
                aria-pressed={!!selected.favorite} onClick={() => void toggleFav(selected.id, !selected.favorite)}>
                <Star size={14} aria-hidden="true" fill={selected.favorite ? "currentColor" : "none"} />중요 표시
              </Button>}
            </div>
            <p className="text-st11 text-body">등록 <time dateTime={issue.created_at}>{fmtDateTime(issue.created_at)}</time>
              {selected?.resolved_at && <> · 해결 <time dateTime={selected.resolved_at}>{fmtDateTime(selected.resolved_at)}</time></>}
            </p>
          </header>
          {editing && selected && <WorkspaceDialog title="이슈 수정" close={() => setEditing(false)} busy={busy} returnTo={editTrigger}>
            <form aria-label="이슈 수정" className="grid min-w-0 gap-3"
              onSubmit={e => { e.preventDefault(); void saveEdit(); }}>
              <IssueFields dialogFocus title={eTitle} description={eDesc} priority={ePrio} busy={busy}
                setTitle={setETitle} setDescription={setEDesc} setPriority={setEPrio} />
              {editError && <Alert variant="destructive">{editError}</Alert>}
              <div className="flex items-center justify-end gap-2 border-t pt-4">
                <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(false)}>취소</Button>
                <Button type="submit" aria-busy={busy} disabled={busy || !eTitle.trim()}>저장</Button>
              </div>
            </form>
          </WorkspaceDialog>}
          <div className="flex flex-wrap items-center gap-2">
            {selected?.status === "open" && <Button type="button" variant="outline" disabled={busy}
              onClick={() => void setStatus(selected, "in_progress")}>진행</Button>}
            {canResolve && <Button type="button" variant="outline" disabled={busy} aria-haspopup="dialog" onClick={() => startAction("resolve")}>해결</Button>}
            {selected && <>
              <Button type="button" variant="outline" disabled={busy} aria-haspopup="dialog" ref={editTrigger} onClick={startEdit}>수정</Button>
              <ShareButton kind="issue" itemId={selected.id} />
              <Button type="button" variant="outline" disabled={busy} aria-haspopup="dialog" onClick={() => startAction("delete")}>삭제</Button>
            </>}
            {selectedShared && <Button type="button" variant="outline" disabled={busy}
              onClick={() => void setHidden(selectedShared.share_id, !selectedShared.hidden)}>
              {selectedShared.hidden ? "다시 보기" : "숨기기"}
            </Button>}
          </div>
          {action && <WorkspaceDialog title={action === "resolve" ? "이슈 해결 확인" : "이슈 삭제 확인"}
            close={() => setAction(null)} busy={busy}>
            <div className="grid min-w-0 gap-3">
              {action === "resolve" ? <>
                <FieldLabel htmlFor="legacy-issue-resolution">해결 내용</FieldLabel>
                <Textarea id="legacy-issue-resolution" rows={3} value={resolution} disabled={busy} data-initial-focus
                  onChange={e => setResolution(e.target.value)} />
              </> : <p className="text-body">이 이슈를 삭제할까요?</p>}
              {actionError && <Alert variant="destructive">{actionError}</Alert>}
              <div className="flex items-center justify-end gap-2 border-t pt-4">
                <Button type="button" variant="outline" disabled={busy} data-initial-focus={action === "delete" || undefined}
                  onClick={() => setAction(null)}>취소</Button>
                <Button type="button" variant={action === "delete" ? "destructive" : "default"} aria-busy={busy}
                  disabled={busy || (action === "resolve" && !resolution.trim())} onClick={() => void (action === "resolve" ? resolve(issue.id) : remove(issue.id))}>
                  {action === "resolve" ? "해결 확인" : "삭제 확인"}
                </Button>
              </div>
            </div>
          </WorkspaceDialog>}
          {issue.description && <p className="whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{issue.description}</p>}
          {issue.resolution && <div className="grid gap-1 border-l pl-3 text-st11 text-body">
            <strong>해결{issue.resolved_by_name ? ` (${issue.resolved_by_name})` : ""}</strong>
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{issue.resolution}</p>
          </div>}
          {selected && <>
            <LinkBar key={"link-" + selected.id} kind="issue" id={selected.id} />
            <RepoLinkBar key={"repo-" + selected.id} kind="issue" id={selected.id} />
            <GitLinkBar key={"git-" + selected.id} kind="issue" id={selected.id} />
          </>}
          <CommentsBar key={issue.id} kind="issue" itemId={issue.id} />
        </>}
      </section>
    </div>
  </section>;
}
