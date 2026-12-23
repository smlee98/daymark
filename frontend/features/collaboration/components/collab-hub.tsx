import { EmptyList } from "@/components/shared/list-state";
import { Inbox, ListChecks } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useEffect, useRef, useState } from "react";

import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Alert } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, type ApiError } from "@/lib/api";
import { scmUrl } from "@/lib/scm-url";
import { isConnected, useFeatures } from "@/hooks/use-features";
import CommentsBar from "@/features/collaboration/components/comments-bar";

type Kind = "issue" | "goal" | "summary";
type Side = "received" | "sent" | "git";
type Load<T> = { items: T[]; state: "loading" | "ready" | "failed" };

interface GitIssue {
  id: number;
  title: string;
  references: string | null;
  web_url: string;
}
interface Item {
  id: string;
  kind: Kind;
  title: string | null;
  summary?: string;
  work_date?: string;
  status?: string;
  description?: string | null;
  resolution?: string | null;
  resolved_by_name?: string | null;
  target_date?: string | null;
  share_id?: string;
  owner_name?: string;
  hidden?: boolean;
  recipients?: { share_id: string; name: string; hidden: boolean }[];
}
type Action = { kind: "resolve" } | { kind: "revoke"; shareId: string };

const KINDS = ["issue", "goal", "summary"] as const;
const KIND_LABEL: Record<Kind, string> = { issue: "이슈", goal: "목표", summary: "업무" };
const STATUS_LABEL: Record<string, string> = {
  open: "열림", in_progress: "진행중", resolved: "해결됨", closed: "종료",
  active: "진행", achieved: "달성", dropped: "중단",
};
const TAB_LABEL: Record<Side, string> = { received: "받은 일", sent: "보낸 일", git: "Git 할당" };
const LOAD_ERROR: Record<Side, string> = {
  received: "받은 일을 불러오지 못했어요.",
  sent: "보낸 일을 불러오지 못했어요.",
  git: "Git 이슈를 불러오지 못했어요.",
};
const LOADING = { items: [], state: "loading" } as const satisfies Load<never>;
const detailSection = "grid min-w-0 content-start gap-4 rounded-2xl border border-border bg-card p-4 sm:p-5";

function isPending(it: Item) {
  return it.kind === "issue" ? it.status === "open" || it.status === "in_progress"
    : it.kind === "goal" && it.status === "active";
}
function titleOf(it: Item) {
  return it.title || it.summary?.slice(0, 40) || "(제목 없음)";
}
function keyOf(it: Item) {
  return it.share_id || `${it.kind}:${it.id}`;
}

/** 협업관리 — 받은 일·보낸 일과 연결된 Git 서비스의 할당 이슈를 함께 확인한다. */
export default function CollabHub() {
  const { features } = useFeatures();
  const gitAvailable = isConnected(features?.scm);
  const [selectedSide, setSide] = useState<Side>("received");
  const side = selectedSide === "git" && !gitAvailable ? "received" : selectedSide;
  const [kindFilter, setKindFilter] = useState<Kind | "all">("all");
  const [pendingOnly, setPendingOnly] = useState(true);
  const [received, setReceived] = useState<Load<Item>>(LOADING);
  const [sent, setSent] = useState<Load<Item>>(LOADING);
  const [git, setGit] = useState<Load<GitIssue>>(LOADING);
  const [previousGitAvailable, setPreviousGitAvailable] = useState(gitAvailable);
  const [revision, setRevision] = useState(0);
  const latestRevision = useRef(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [resolution, setResolution] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const detail = useRef<HTMLElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const actionTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && revision === latestRevision.current;
    const opts = { signal: controller.signal, cache: "no-store" } as const;
    void Promise.all(KINDS.map(async kind => {
      const rows = await api<Item[]>(`/shares/received?kind=${kind}`, opts);
      return rows.map(it => ({ ...it, kind }));
    })).then(parts => {
      if (isCurrent()) setReceived({ items: parts.flat(), state: "ready" });
    }).catch(() => {
      if (isCurrent()) setReceived({ items: [], state: "failed" });
    });
    void api<Item[]>("/shares/mine", opts).then(items => {
      if (isCurrent()) setSent({ items, state: "ready" });
    }).catch(() => {
      if (isCurrent()) setSent({ items: [], state: "failed" });
    });
    return () => controller.abort();
  }, [revision]);

  // Clear results from the previous connection before rendering a new connection.
  if (gitAvailable !== previousGitAvailable) {
    setPreviousGitAvailable(gitAvailable);
    setGit(LOADING);
  }

  useEffect(() => {
    if (!gitAvailable) return;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && revision === latestRevision.current;
    void api<{ items: GitIssue[] }>("/me/scm/issues?scope=assigned_to_me&state=opened&per_page=100", {
      signal: controller.signal, cache: "no-store",
    }).then(({ items }) => {
      if (isCurrent()) setGit({ items, state: "ready" });
    }).catch(() => {
      if (isCurrent()) setGit({ items: [], state: "failed" });
    });
    return () => controller.abort();
  }, [gitAvailable, revision]);

  const share = side === "received" ? received : sent;
  const view = side === "git" ? git : share;
  const list = share.items.filter(it => (kindFilter === "all" || it.kind === kindFilter)
    && !(side === "received" && pendingOnly && !isPending(it)));
  const selected = side === "git" ? null : list.find(it => keyOf(it) === selectedKey) ?? null;
  const sides: Side[] = gitAvailable ? ["received", "sent", "git"] : ["received", "sent"];
  const counts: Record<Side, number> = {
    received: received.items.filter(isPending).length,
    sent: sent.items.length,
    git: git.items.length,
  };

  useEffect(() => {
    if (!notice) return;
    feedback.current?.focus({ preventScroll: true });
  }, [notice]);

  function beginAction(next: Action, trigger: HTMLButtonElement) {
    actionTrigger.current = trigger;
    setError("");
    setResolution("");
    setAction(next);
  }

  function cancelAction() {
    if (busy) return;
    setError("");
    setResolution("");
    setAction(null);
  }

  function clearSelection() {
    setSelectedKey(null);
    setAction(null);
    setResolution("");
    setError("");
  }

  function reload() {
    clearSelection();
    setReceived(LOADING);
    setSent(LOADING);
    setGit(LOADING);
    setRevision(++latestRevision.current);
  }

  async function mutate(url: string, options: RequestInit, message: string) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await api(url, options);
      reload();
      setNotice(message);
    } catch (e) {
      const status = (e as ApiError).status;
      if (status === 401 || status === 403 || status === 404) {
        reload();
        setNotice("접근 권한이 변경됐어요. 목록을 다시 확인해 주세요.");
      } else {
        setError("변경을 저장하지 못했어요. 다시 시도해 주세요.");
      }
    } finally {
      setBusy(false);
    }
  }

  function select(it: Item) {
    clearSelection();
    setSelectedKey(keyOf(it));
    detail.current?.focus();
  }

  function resolveItem(it: Item) {
    const goal = it.kind === "goal";
    if (!goal && !resolution.trim()) return;
    void mutate(goal ? `/goals/${it.id}/complete` : `/issues/${it.id}/resolve`,
      { method: "POST", body: JSON.stringify({ resolution: resolution.trim() || null }) },
      goal ? "목표를 달성했어요." : "이슈를 해결했어요.");
  }

  const status = (it: Item) => it.status && <Badge variant={isPending(it) ? "secondary" : "outline"}>
    {STATUS_LABEL[it.status] || it.status}
  </Badge>;

  return (
    <div className="grid min-w-0 gap-4 [overflow-wrap:anywhere]">
      <Card role="region" aria-label="협업 관리 설정" className={detailSection}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-t4 font-semibold">협업 관리</h2>
          <Button type="button" variant="outline" disabled={busy || view.state === "loading"}
            onClick={() => { setNotice(""); reload(); }}>새로고침</Button>
        </div>
        <div role="group" aria-label="협업 종류" className="flex flex-wrap gap-1 rounded-xl bg-muted p-1 sm:w-fit">
          {sides.map(value => (
            <Button key={value} type="button" variant="ghost"
              className="flex-1 px-2 text-muted-foreground aria-pressed:bg-card aria-pressed:text-accent-foreground sm:flex-none sm:px-4"
              aria-pressed={side === value} disabled={busy}
              onClick={() => { setSide(value); clearSelection(); setNotice(""); }}>
              {TAB_LABEL[value]}{counts[value] > 0 && ` ${counts[value]}`}
            </Button>
          ))}
        </div>
        {side !== "git" && <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div role="group" aria-label="항목 유형" className="flex flex-wrap gap-2">
            {(["all", ...KINDS] as const).map(kind => (
              <Button key={kind} type="button" size="sm"
                variant={kindFilter === kind ? "secondary" : "ghost"} aria-pressed={kindFilter === kind}
                disabled={busy} onClick={() => { setKindFilter(kind); clearSelection(); }}>
                {kind === "all" ? "전체" : KIND_LABEL[kind]}
              </Button>
            ))}
          </div>
          {side === "received" && <label className="flex w-fit items-center gap-2 text-st11 text-body">
            <Checkbox checked={pendingOnly}
              disabled={busy} onCheckedChange={event => { setPendingOnly(event === true); clearSelection(); }} />
            미처리만
          </label>}
        </div>}
        <p className="text-st11 text-muted-foreground">
          {side === "received" && "받은 이슈와 목표를 처리하거나 댓글을 남기세요."}
          {side === "sent" && "공유한 일의 진행 상황과 받는 사람을 확인할 수 있어요."}
          {side === "git" && "연결된 Git 서비스에서 나에게 할당한 열린 이슈예요."}
        </p>
        {notice && <p ref={feedback} role="status" tabIndex={-1} className="text-st11 text-body">{notice}</p>}
      </Card>

      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section aria-label="협업 목록" className={detailSection}>
          <h3 className="text-t6 font-bold">{TAB_LABEL[side]}</h3>
          {view.state === "loading" && <p role="status" className="text-st11 text-body">불러오는 중…</p>}
          {view.state === "failed" && <div className="grid gap-2">
            <Alert variant="destructive">{LOAD_ERROR[side]}</Alert>
            <Button type="button" variant="outline" className="justify-self-start" disabled={busy}
              onClick={() => { setNotice(""); reload(); }}>다시 시도</Button>
          </div>}
          {view.state === "ready" && (side === "git" ? (
            git.items.length ? <ul className="m-0 grid list-none gap-2 p-0">{git.items.map(issue => {
              const url = scmUrl(issue.web_url);
              return <li key={issue.id} className="min-w-0">
                {url ? <Button asChild variant="outline" className="h-auto min-h-[38px] w-full justify-start whitespace-normal py-2 text-left">
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    <span className="min-w-0">{issue.references && `${issue.references} · `}{issue.title}</span>
                    <span className="ml-auto shrink-0 text-st11" aria-label="새 탭에서 열기">열기 ↗</span>
                  </a>
                </Button> : <span className="text-st11 text-body">{issue.title}</span>}
              </li>;
            })}</ul> : <EmptyList icon={ListChecks} message="할당된 열린 이슈가 없어요." />
          ) : (
            list.length ? <ul className="m-0 grid list-none gap-2 p-0">{list.map(it => (
              <li key={keyOf(it)} className="min-w-0">
                <Button type="button" variant="outline" className="h-auto min-h-[38px] w-full flex-col items-start gap-1 whitespace-normal py-2 text-left aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                  aria-label={titleOf(it)} aria-pressed={selectedKey === keyOf(it)} disabled={busy} onClick={() => select(it)}>
                  <span className="flex min-w-0 flex-wrap gap-2"><Badge variant="outline">{KIND_LABEL[it.kind]}</Badge>{status(it)}</span>
                  <span className="w-full text-st10">{titleOf(it)}</span>
                  <span className="w-full text-st11 font-normal text-body">{side === "received" ? `공유한 사람: ${it.owner_name || "알 수 없음"}`
                    : `받는 사람: ${it.recipients?.map(r => r.name).join(", ") || "없음"}`}</span>
                </Button>
              </li>
            ))}</ul> : <EmptyList icon={Inbox} message="해당하는 항목이 없어요." />
          ))}
        </section>

        <section aria-label="협업 상세" ref={detail} tabIndex={-1} className={`${detailSection} scroll-mt-24`}>
          {side === "git" ? <p className="text-st11 text-body">목록에서 이슈를 선택하면 연결된 Git 서비스에서 열려요.</p>
            : !selected ? <p className="text-st11 text-body">목록에서 항목을 선택해 주세요.</p> : <>
              <div className="grid gap-2">
                <div className="flex flex-wrap gap-2"><Badge variant="outline">{KIND_LABEL[selected.kind]}</Badge>{status(selected)}</div>
                <h3 className="text-t5 font-bold">{titleOf(selected)}</h3>
                <p className="flex flex-wrap gap-2 text-st11 text-body">
                  {side === "received" && <span>공유한 사람: {selected.owner_name}</span>}
                  {selected.work_date && <time dateTime={selected.work_date}>{selected.work_date}</time>}
                  {selected.target_date && <span>목표일 <time dateTime={selected.target_date}>{selected.target_date}</time></span>}
                </p>
              </div>
              {side === "received" && <div className="flex flex-wrap gap-2">
                {isPending(selected) && <Button type="button" variant="outline" disabled={busy} aria-haspopup="dialog"
                  onClick={event => beginAction({ kind: "resolve" }, event.currentTarget)}>
                  {selected.kind === "goal" ? "달성" : "해결"}
                </Button>}
                {selected.share_id && <Button type="button" variant="outline" disabled={busy || !!action}
                  onClick={() => void mutate(`/shares/${selected.share_id}/hidden`,
                    { method: "PATCH", body: JSON.stringify({ hidden: !selected.hidden }) },
                    selected.hidden ? "목록에 다시 표시했어요." : "목록에서 숨겼어요.")}>
                  {selected.hidden ? "다시 보기" : "숨기기"}
                </Button>}
              </div>}
              {action?.kind === "resolve" && <WorkspaceDialog title={selected.kind === "goal" ? "목표 달성" : "이슈 해결"}
                close={cancelAction} busy={busy} returnTo={actionTrigger}>
                <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => { event.preventDefault(); resolveItem(selected); }}>
                  <p className="text-st10 font-semibold [overflow-wrap:anywhere]">{titleOf(selected)}</p>
                  <div className="grid min-w-0 gap-2">
                    <Label htmlFor="collab-resolution">{selected.kind === "goal" ? "달성 내용 (선택)" : "해결 내용"}</Label>
                    <Textarea id="collab-resolution" rows={4} data-initial-focus value={resolution} disabled={busy} required={selected.kind === "issue"}
                      onChange={event => setResolution(event.target.value)} />
                  </div>
                  {error && <Alert variant="destructive">{error}</Alert>}
                  <div className="flex justify-end gap-2 border-t pt-4">
                    <Button type="button" variant="outline" disabled={busy} onClick={cancelAction}>취소</Button>
                    <Button type="submit" aria-busy={busy} disabled={busy || (selected.kind === "issue" && !resolution.trim())}>
                      {selected.kind === "goal" ? "달성 확인" : "해결 확인"}
                    </Button>
                  </div>
                </form>
              </WorkspaceDialog>}
              {(selected.summary || selected.description) &&
                <p className="whitespace-pre-wrap rounded-lg bg-muted p-4 text-st10 text-body">{selected.summary || selected.description}</p>}
              {selected.resolution && <p className="whitespace-pre-wrap text-st11 text-body">
                {selected.kind === "goal" ? "달성" : "해결"}{selected.resolved_by_name ? ` (${selected.resolved_by_name})` : ""}: {selected.resolution}
              </p>}
              {side === "sent" && selected.recipients && <div className="grid gap-2">
                <h4 className="m-0 text-st11 font-semibold">받는 사람 {selected.recipients.length}</h4>
                {selected.recipients.map(recipient => (
                  <div key={recipient.share_id} className="grid gap-2 border-t border-border pt-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 text-st11">{recipient.name}</span>
                      {recipient.hidden && <Badge variant="outline">숨김</Badge>}
                      <Button type="button" variant="ghost" size="sm" className="ml-auto" disabled={busy} aria-haspopup="dialog"
                        onClick={event => beginAction({ kind: "revoke", shareId: recipient.share_id }, event.currentTarget)}>공유 해제</Button>
                    </div>
                    {action?.kind === "revoke" && action.shareId === recipient.share_id && <AlertDialog open
                      onOpenChange={open => { if (!open) cancelAction(); }}>
                      <AlertDialogContent onEscapeKeyDown={event => { if (busy) event.preventDefault(); }}
                        onCloseAutoFocus={event => {
                          event.preventDefault();
                          if (actionTrigger.current?.isConnected) actionTrigger.current.focus({ preventScroll: true });
                        }}>
                        <AlertDialogHeader>
                          <AlertDialogTitle>공유 해제</AlertDialogTitle>
                          <AlertDialogDescription>
                            {recipient.name} 님과의 공유를 해제할까요? 해제하면 이 항목을 볼 수 없어요.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        {error && <Alert variant="destructive">{error}</Alert>}
                        <AlertDialogFooter>
                          <AlertDialogCancel disabled={busy}>취소</AlertDialogCancel>
                          <Button type="button" variant="destructive" disabled={busy} aria-busy={busy}
                            onClick={() => void mutate(`/shares/${recipient.share_id}`, { method: "DELETE" }, "공유를 해제했어요.")}>
                            공유 해제 확인
                          </Button>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>}
                  </div>
                ))}
              </div>}
              {error && !action && <Alert variant="destructive">{error}</Alert>}
              <CommentsBar key={keyOf(selected)} kind={selected.kind} itemId={selected.id} />
            </>}
        </section>
      </div>
    </div>
  );
}
