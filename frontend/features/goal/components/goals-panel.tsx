import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Flag, Star } from "lucide-react";

import { api, type ApiError } from "@/lib/api";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { usePageWindow } from "@/hooks/use-paged";
import { DatePicker } from "@/components/shared/date-picker";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ViewFilter } from "@/components/shared/view-filter";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { AccountRecordList, AccountRecordRow } from "@/features/legacy/components/account-record-list";
import { Textarea } from "@/components/ui/textarea";
import CommentsBar from "@/features/collaboration/components/comments-bar";
import GitLinkBar from "@/features/scm/components/git-link-bar";
import LinkBar from "@/features/legacy/components/link-bar";
import Pager from "@/components/shared/pager";
import RepoLinkBar from "@/features/scm/components/repo-link-bar";
import ShareButton from "@/features/collaboration/components/share-button";

interface Goal {
  id: string;
  title: string;
  description: string | null;
  target_date: string | null;
  status: string;
  resolution?: string | null;
  created_at: string;
  achieved_at: string | null;
  achieved_by_name?: string | null;
  favorite?: boolean;
}
interface SharedGoal {
  id: string;
  share_id: string;
  owner_name: string;
  hidden: boolean;
  title: string;
  status: string;
  description: string | null;
  resolution?: string | null;
  resolved_by_name?: string | null;
  target_date: string | null;
  created_at: string;
}
interface Fav { id: string; title: string; status: string; owner_name: string | null; }
interface Counts { active: number; done: number; shared: number; }

const statusLabels: Record<string, string> = { active: "진행", achieved: "달성", dropped: "중단" };

type View = "active" | "done" | "shared";

/** 목표 — 토글(진행/완료/공유받음, 카운트) + 중요(★) 바 + 마스터-디테일. */
export default function GoalsPanel() {
  const [view, setView] = useState<View>("active");
  const [counts, setCounts] = useState<Counts>({ active: 0, done: 0, shared: 0 });
  const [favs, setFavs] = useState<Fav[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const sharedRequest = useRef<AbortController>(null);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedError, setSharedError] = useState(false);
  const [action, setAction] = useState<"complete" | "delete" | null>(null);
  const [actionError, setActionError] = useState("");
  const [resolution, setResolution] = useState("");
  const detail = useRef<HTMLElement>(null);
  const detailId = useId();

  const activeList = usePageWindow<Goal>(`/goals?status=active`, 15, view === "active");
  const doneList = usePageWindow<Goal>(`/goals?status=achieved,dropped`, 15, view === "done");
  const [shared, setShared] = useState<SharedGoal[]>([]);

  const [selected, setSelected] = useState<Goal | null>(null);
  const [selectedShared, setSelectedShared] = useState<SharedGoal | null>(null);

  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState("");
  const editTrigger = useRef<HTMLButtonElement>(null);
  const [eTitle, setETitle] = useState("");
  const [eDesc, setEDesc] = useState("");
  const [eDue, setEDue] = useState("");

  const loadCounts = useCallback((signal?: AbortSignal) => {
    return api<Counts>("/goals/counts", { signal }).then(data => {
      if (!signal?.aborted) setCounts(data);
    }, () => { /* counts are optional */ });
  }, []);
  const loadFavs = useCallback((signal?: AbortSignal) => {
    return api<{ items: Fav[] }>("/favorites?kind=goal", { signal }).then(data => {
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
      const items = await api<SharedGoal[]>("/shares/received?kind=goal", { cache: "no-store", signal });
      if (signal.aborted) return;
      setShared(items);
      const found = favoriteId ? items.find(item => item.id === favoriteId) ?? null : null;
      setSharedError(false);
      if (favoriteId) {
        selectGoal(null, found);
        if (!found) setErr("공유가 해제되었거나 숨김 처리된 항목입니다.");
      } else {
        setSelectedShared(current => current ? items.find(item => item.share_id === current.share_id) ?? null : null);
      }
    } catch {
      if (signal.aborted) return;
      setShared([]);
      setSelectedShared(null);
      setSharedError(true);
    } finally {
      if (!signal.aborted) {
        sharedRequest.current = null;
        setSharedLoading(false);
      }
    }
  }

  function reloadAll() {
    activeList.reload(); doneList.reload(); loadCounts(); loadFavs();
    if (view === "shared") loadShared();
  }

  function selectGoal(goal: Goal | null, sharedGoal: SharedGoal | null, focus = true) {
    setSelected(goal);
    setSelectedShared(sharedGoal);
    setEditing(false);
    setAction(null);
    setResolution("");
    setErr("");
    if (focus) requestAnimationFrame(() => detail.current?.focus());
  }

  function startEdit() {
    if (!selected) return;
    setETitle(selected.title); setEDesc(selected.description || ""); setEDue(selected.target_date || "");
    setEditError("");
    setEditing(true);
  }
  async function saveEdit() {
    if (busy || !selected || !eTitle.trim()) return;
    setBusy(true); setEditError("");
    try {
      await api(`/goals/${selected.id}`, { method: "PUT", body: JSON.stringify({ title: eTitle.trim(), description: eDesc || null, target_date: eDue || null }) });
      setSelected({ ...selected, title: eTitle.trim(), description: eDesc || null, target_date: eDue || null });
      setEditing(false);
      reloadAll();
    } catch (ex) { setEditError((ex as ApiError).message); }
    finally { setBusy(false); }
  }

  async function toggleFav(itemId: string, fav: boolean) {
    try {
      await api("/favorites", { method: "POST", body: JSON.stringify({ kind: "goal", item_id: itemId, favorite: fav }) });
      loadFavs();
      activeList.reload(); doneList.reload();
      setSelected(current => current?.id === itemId ? { ...current, favorite: fav } : current);
    } catch (ex) { setErr((ex as ApiError).message); }
  }

  async function complete(id: string) {
    if (busy) return;
    setBusy(true); setActionError("");
    try {
      await api(`/goals/${id}/complete`, { method: "POST", body: JSON.stringify({ resolution: resolution.trim() || null }) });
      selectGoal(null, null);
      reloadAll();
    } catch (ex) { setActionError((ex as ApiError).message); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (busy) return;
    setBusy(true); setActionError("");
    try {
      await api(`/goals/${id}`, { method: "DELETE" });
      selectGoal(null, null);
      reloadAll();
    } catch (ex) { setActionError((ex as ApiError).message); }
    finally { setBusy(false); }
  }
  async function setHidden(shareId: string, hidden: boolean) {
    setBusy(true); setErr("");
    try {
      await api(`/shares/${shareId}/hidden`, { method: "PATCH", body: JSON.stringify({ hidden }) });
      selectGoal(null, null);
      loadShared(); loadCounts();
    } catch (ex) { setErr((ex as ApiError).message); }
    finally { setBusy(false); }
  }

  function selectView(next: View) {
    if (next !== "shared") {
      sharedRequest.current?.abort();
      sharedRequest.current = null;
      setSharedLoading(false);
    }
    setView(next);
    selectGoal(null, null, false);
    if (next === "shared" && view !== next) void loadShared();
  }

  async function openFavorite(f: Fav) {
    if (f.owner_name) {
      setView("shared");
      selectGoal(null, null, false);
      await loadShared(f.id);
      return;
    }
    const v: View = f.status === "active" ? "active" : "done";
    selectView(v);
    const pool = v === "active" ? activeList : doneList;
    const inPage = pool.pageItems.find((x) => x.id === f.id);
    if (inPage) { selectGoal(inPage, null); return; }
    try {
      const it = await api<Goal>(`/goals/${f.id}`);
      selectGoal({ ...it, favorite: true }, null);
    } catch (ex) { setErr((ex as ApiError).message); }
  }


  const list = view === "active" ? activeList : doneList;
  const current = selected ?? selectedShared;
  const disabled = busy;
  const resolutionId = detailId + "-resolution";
  return (
    <div className="wm-settings grid min-w-0 gap-6">
      <header className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-t4 font-semibold">내 목표</h2>
        </div>
        <ViewFilter label="목표 보기" value={view} disabled={disabled} onValueChange={selectView}
          choices={[["active", `진행 ${counts.active}`], ["done", `완료 ${counts.done}`], ["shared", `공유받음 ${counts.shared}`]]} />
        {err && <Alert variant="destructive">{err}</Alert>}
        {!!favs.length && <div className="grid gap-2">
          <h3 className="text-st11 font-semibold">중요 목표</h3>
          <ul className="m-0 flex min-w-0 list-none flex-wrap gap-2 p-0">
            {favs.map(f => <li key={f.id} className="min-w-0 max-w-full">
              <Button type="button" variant="outline" disabled={disabled} className="max-w-full"
                onClick={() => void openFavorite(f)} title={f.owner_name ? `공유받음 (${f.owner_name})` : undefined}>
                <Star size={14} aria-hidden="true" /><span className="truncate">{f.title}</span>
              </Button>
            </li>)}
          </ul>
        </div>}
      </header>
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section aria-label="목표 목록" className="grid min-w-0 gap-2">
          {view !== "shared" ? <>
            {list.err && <Alert variant="destructive" className="grid gap-2">
              {list.err}
              <Button type="button" variant="outline" className="justify-self-start" onClick={list.reload}>다시 시도</Button>
            </Alert>}
            {list.loading && <ListLoading>목표를 불러오고 있어요.</ListLoading>}
            {!list.err && !list.loading && !list.pageItems.length && <EmptyList icon={Flag} message="표시할 목표가 없어요." />}
            {!list.err && list.pageItems.length > 0 && <AccountRecordList>
              {list.pageItems.map(goal => <GoalRow key={goal.id} goal={goal}
                pressed={selected?.id === goal.id} disabled={disabled} onSelect={() => selectGoal(goal, null)}
                action={<Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 aria-pressed:text-accent-foreground" disabled={disabled}
                  aria-label={goal.title + " 중요 표시"} aria-pressed={!!goal.favorite} onClick={() => void toggleFav(goal.id, !goal.favorite)}>
                  <Star size={16} aria-hidden="true" fill={goal.favorite ? "currentColor" : "none"} />
                </Button>} />)}
            </AccountRecordList>}
            {!list.err && <Pager page={list.page} totalPages={list.totalPages} hasNext={list.hasNext} onChange={list.goto} />}
          </> : <>
            {sharedError ? <Alert variant="destructive" className="grid gap-2">
              공유받은 목표를 불러오지 못했어요.
              <Button type="button" variant="outline" disabled={sharedLoading} className="justify-self-start" onClick={() => void loadShared()}>다시 시도</Button>
            </Alert> : sharedLoading ? <ListLoading>공유받은 목표를 확인하고 있어요.</ListLoading> :
              !shared.length ? <EmptyList icon={Flag} message="공유받은 목표가 없어요." /> :
              <AccountRecordList>
                {shared.map(goal => <GoalRow key={goal.share_id} goal={goal} owner={goal.owner_name}
                  pressed={selectedShared?.share_id === goal.share_id}
                  disabled={disabled} onSelect={() => selectGoal(null, goal)} />)}
              </AccountRecordList>}
          </>}
        </section>

        <section aria-label="목표 상세" tabIndex={-1} ref={detail} className="grid min-w-0 scroll-mt-24 gap-4 border-t pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
          {!current ? <EmptyList icon={Flag} message="목록에서 목표를 선택해 주세요." /> : <>
            <header className="grid gap-2 border-b border-line pb-3">
              <h3 className="text-t5 font-semibold [overflow-wrap:anywhere]">{current.title}</h3>
              <div className="flex flex-wrap items-center gap-2 text-st11 text-body">
                <GoalStatus value={current.status} />
                {current.target_date && <span>목표 날짜 <time dateTime={current.target_date}>{current.target_date}</time></span>}
                {selectedShared && <span className="[overflow-wrap:anywhere]">공유 · {selectedShared.owner_name}</span>}
              </div>
              <div className="text-st11 text-body">
                등록 <time dateTime={current.created_at}>{fmtDateTime(current.created_at)}</time>
                {selected?.achieved_at && <> · 달성 <time dateTime={selected.achieved_at}>{fmtDateTime(selected.achieved_at)}</time></>}
              </div>
            </header>
            {editing && selected && <WorkspaceDialog title="목표 수정" close={() => setEditing(false)} busy={busy} returnTo={editTrigger}>
              <form className="grid gap-3" aria-label="목표 수정" onSubmit={event => { event.preventDefault(); if (!busy) void saveEdit(); }}>
                <GoalFields dialogFocus title={eTitle} date={eDue} description={eDesc} setTitle={setETitle} setDate={setEDue} setDescription={setEDesc} disabled={busy} />
                {editError && <Alert variant="destructive">{editError}</Alert>}
                <div className="flex items-center justify-end gap-2 border-t pt-4">
                  <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(false)}>취소</Button>
                  <Button type="submit" aria-busy={busy} disabled={busy || !eTitle.trim()}>저장</Button>
                </div>
              </form>
            </WorkspaceDialog>}
            <div className="flex flex-wrap items-center gap-2">
              {current.status === "active" && <Button type="button" variant="outline" disabled={busy}
                aria-haspopup="dialog" onClick={() => { setActionError(""); setResolution(""); setAction("complete"); }}>달성</Button>}
              {selected && <>
                <Button type="button" variant="outline" disabled={busy} aria-haspopup="dialog" ref={editTrigger} onClick={startEdit}>수정</Button>
                <ShareButton kind="goal" itemId={selected.id} />
                <Button type="button" variant="outline" disabled={busy} aria-haspopup="dialog" onClick={() => { setActionError(""); setAction("delete"); }}>삭제</Button>
              </>}
              {selectedShared && <Button type="button" variant="outline" disabled={busy}
                onClick={() => void setHidden(selectedShared.share_id, !selectedShared.hidden)}>
                {selectedShared.hidden ? "다시 보기" : "숨기기"}
              </Button>}
            </div>
            {action && <WorkspaceDialog title={action === "complete" ? "목표 달성 확인" : "목표 삭제 확인"}
              close={() => setAction(null)} busy={busy}>
              <div className="grid min-w-0 gap-3">
                {action === "complete" ? <>
                  <FieldLabel htmlFor={resolutionId}>달성 내용 (선택)</FieldLabel>
                  <Textarea id={resolutionId} rows={3} value={resolution} disabled={busy} data-initial-focus
                    onChange={e => setResolution(e.target.value)} />
                </> : <p className="text-body">이 목표를 삭제할까요?</p>}
                {actionError && <Alert variant="destructive">{actionError}</Alert>}
                <div className="flex items-center justify-end gap-2 border-t pt-4">
                  <Button type="button" variant="outline" disabled={busy} data-initial-focus={action === "delete" || undefined}
                    onClick={() => setAction(null)}>취소</Button>
                  <Button type="button" variant={action === "delete" ? "destructive" : "default"} aria-busy={busy}
                    disabled={busy} onClick={() => void (action === "complete" ? complete(current.id) : remove(current.id))}>
                    {action === "complete" ? "달성 확인" : "삭제 확인"}
                  </Button>
                </div>
              </div>
            </WorkspaceDialog>}
            {current.description && <p className="whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{current.description}</p>}
            {current.resolution && <div className="grid gap-1 border-l pl-3 text-st11 text-body">
              <p className="font-semibold">달성{(selected?.achieved_by_name || selectedShared?.resolved_by_name) &&
                ` (${selected?.achieved_by_name || selectedShared?.resolved_by_name})`}</p>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{current.resolution}</p>
            </div>}
            <div key={selectedShared?.share_id ?? current.id} className="min-w-0 [overflow-wrap:anywhere]">
              {selected && <>
                <LinkBar kind="goal" id={selected.id} />
                <RepoLinkBar kind="goal" id={selected.id} />
                <GitLinkBar kind="goal" id={selected.id} />
              </>}
              <CommentsBar kind="goal" itemId={current.id} />
            </div>
          </>}
        </section>
      </div>

    </div>
  );
}

function GoalStatus({ value }: { value: string }) {
  return <span className="rounded-lg bg-muted px-2 py-1">{Object.hasOwn(statusLabels, value) ? statusLabels[value] : value}</span>;
}

function GoalRow({ goal, owner, pressed, disabled, onSelect, action }: {
  goal: Goal | SharedGoal; owner?: string; pressed: boolean; disabled: boolean; onSelect: () => void; action?: ReactNode;
}) {
  return <AccountRecordRow title={goal.title} aria-label={goal.title} selected={pressed} disabled={disabled}
    onClick={onSelect} action={action}
    metadata={<>
      <span>{Object.hasOwn(statusLabels, goal.status) ? statusLabels[goal.status] : goal.status}</span>
      {owner && <span>공유 · {owner}</span>}
      {goal.target_date && <time dateTime={goal.target_date}>{goal.target_date}</time>}
      <span>등록 <time dateTime={goal.created_at}>{fmtDateTime(goal.created_at)}</time></span>
    </>} />;
}

function GoalFields({ title, date, description, setTitle, setDate, setDescription, disabled, autoFocus, dialogFocus }: {
  title: string; date: string; description: string;
  setTitle: (value: string) => void; setDate: (value: string) => void; setDescription: (value: string) => void;
  disabled: boolean; autoFocus?: boolean; dialogFocus?: boolean;
}) {
  const id = useId();
  return <FieldGroup className="gap-4">
    <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)]">
      <Field className="min-w-0">
        <FieldLabel htmlFor={id + "-title"}>목표 제목</FieldLabel>
        <Input id={id + "-title"} required value={title} disabled={disabled} autoFocus={autoFocus} data-initial-focus={dialogFocus || undefined} onChange={e => setTitle(e.target.value)} />
      </Field>
      <Field className="min-w-0">
        <FieldLabel htmlFor={id + "-date"}>목표 날짜 (선택)</FieldLabel>
        <DatePicker id={id + "-date"} label="목표 날짜 (선택)" value={date} disabled={disabled} onChange={setDate} />
      </Field>
    </div>
    <Field>
      <FieldLabel htmlFor={id + "-description"}>설명 (선택)</FieldLabel>
      <Textarea id={id + "-description"} rows={5} value={description} disabled={disabled} onChange={e => setDescription(e.target.value)} />
    </Field>
  </FieldGroup>;
}
