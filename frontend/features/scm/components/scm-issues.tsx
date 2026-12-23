import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useCallback, useEffect, useRef, useState } from "react";

import type { ApiError } from "@/lib/api";
import {
  changeIssueState, createIssueNote, createScmIssue, getIssue, getScmCredential, listIssueMembers, listIssueMilestones,
  listIssueNotes, listIssueRepos, listIssues, listOptionalIssueNotes, updateIssue,
  type Issue, type Member, type MilestoneOption, type Note, type Repo,
} from "@/features/scm/api/issue-api";
import IssueFields from "@/features/scm/components/issue-fields";
import IssueList, { issueStateLabel } from "@/features/scm/components/issue-list";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { scmUrl } from "@/lib/scm-url";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export default function ScmIssues({ embeddedRepo, write = true, canReadNotes = true, canReadMembers = true,
  canReadMilestones = true, onIssuesChanged, onAccessDenied }: {
  embeddedRepo?: { id: string; label?: string }; write?: boolean; canReadNotes?: boolean;
  canReadMembers?: boolean; canReadMilestones?: boolean; onIssuesChanged?: () => void; onAccessDenied?: () => void;
} = {}) {
  const embedded = !!embeddedRepo;
  const [configured, setConfigured] = useState(true);
  const [connected, setConnected] = useState(embedded);
  const [valid, setValid] = useState(embedded);
  const [repos, setRepos] = useState<Repo[]>([]);

  const [target, setTarget] = useState(embeddedRepo ? `repo:${embeddedRepo.id}` : "assigned_to_me");
  const [state, setState] = useState("all");
  const [q, setQ] = useState("");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState<number | null>(null);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const [sel, setSel] = useState<Issue | null>(null);
  const [detail, setDetail] = useState<Issue | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // 새 이슈 작성
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState("");
  const [cRepo, setCRepo] = useState(embeddedRepo?.id || "");
  const [cTitle, setCTitle] = useState("");
  const [cDesc, setCDesc] = useState("");
  const [cLabels, setCLabels] = useState("");
  // 상세 편집 / 댓글
  const [editing, setEditing] = useState(false);
  const [eTitle, setETitle] = useState("");
  const [eDesc, setEDesc] = useState("");
  const [eLabels, setELabels] = useState("");
  const [notes, setNotes] = useState<Note[]>([]);
  const [commenting, setCommenting] = useState(false);
  const [noteBody, setNoteBody] = useState("");
  const [busy, setBusy] = useState(false);
  // 담당자(GitLab 멤버)
  const [members, setMembers] = useState<Member[]>([]);
  const [cAssignees, setCAssignees] = useState<number[]>([]);
  const [eAssignees, setEAssignees] = useState<number[]>([]);
  // 마일스톤·마감일
  const [msList, setMsList] = useState<MilestoneOption[]>([]);
  const [cMilestone, setCMilestone] = useState("");
  const [cDue, setCDue] = useState("");
  const [eMilestone, setEMilestone] = useState("");
  const [eDue, setEDue] = useState("");


  const listRequest = useRef<AbortController | undefined>(undefined);
  const detailRequest = useRef<AbortController | undefined>(undefined);
  const detailRegion = useRef<HTMLElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const active = useRef(false);
  const denied = useRef(onAccessDenied);
  useEffect(() => { denied.current = onAccessDenied; }, [onAccessDenied]);

  const clearDetail = useCallback(() => {
    detailRequest.current?.abort();
    setSel(null); setDetail(null); setNotes([]); setCommenting(false); setNoteBody(""); setEditing(false); setDetailLoading(false);
  }, []);

  const fail = useCallback((error: unknown, message: string) => {
    if ([401, 403, 404].includes((error as ApiError)?.status)) {
      listRequest.current?.abort();
      clearDetail();
      setIssues([]); setTotalPages(null); setNextPage(null); setLoading(false);
      setCreating(false);
      setErr("Git 이슈에 접근할 수 없어요. 연결이나 저장소 권한을 확인해 주세요.");
      denied.current?.();
    } else {
      setErr(message);
    }
  }, [clearDetail]);

  useEffect(() => {
    if (embedded) return;
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      try {
        const status = await getScmCredential(signal);
        if (signal.aborted) return;
        setConfigured(status.configured); setConnected(status.connected); setValid(status.valid);
        if (status.connected && status.valid) {
          const r = await listIssueRepos(signal);
          if (!signal.aborted) setRepos(r.items);
        }
      } catch {
        if (!signal.aborted) setErr("Git 연결 상태를 불러오지 못했어요.");
      }
    })();
    return () => controller.abort();
  }, [embedded]);

  const search = useRef(q);
  useEffect(() => { search.current = q; }, [q]);
  function resetList() {
    listRequest.current?.abort();
    setLoading(true); setErr(""); setIssues([]); setTotalPages(null); setNextPage(null);
  }

  function changeTarget(next: string) {
    if (next === target) return;
    clearDetail();
    resetList();
    setTarget(next);
  }

  function changeState(next: string) {
    if (next === state) return;
    clearDetail();
    resetList();
    setState(next);
  }

  const load = useCallback((p: number) => {
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    const qs = new URLSearchParams({ state, page: String(p), per_page: "20" });
    if (target.startsWith("repo:")) qs.set("project_id", target.slice(5));
    else qs.set("scope", target);
    if (search.current.trim()) qs.set("search", search.current.trim());
    return listIssues(qs, request.signal).then(r => {
      if (request.signal.aborted) return;
      setIssues(r.items); setNextPage(r.next_page ?? null); setTotalPages(r.total_pages ?? null); setPage(p);
    }, error => {
      if (!request.signal.aborted) fail(error, "Git 이슈 목록을 불러오지 못했어요.");
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
  }, [target, state, fail]);

  useEffect(() => {
    if (connected && valid) void load(1);
    return () => listRequest.current?.abort();
  }, [connected, valid, load]);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      detailRequest.current?.abort();
    };
  }, []);

  const editProject = editing ? String(detail?.project_id || "") : "";
  const optionProject = creating ? cRepo : editProject;
  const optionScope = JSON.stringify([optionProject, write, canReadMembers, canReadMilestones]);
  const [previousOptionScope, setPreviousOptionScope] = useState(optionScope);
  if (previousOptionScope !== optionScope) {
    setPreviousOptionScope(optionScope);
    setMembers([]);
    setMsList([]);
  }
  useEffect(() => {
    if (!write || !optionProject) return;
    const controller = new AbortController();
    const { signal } = controller;
    const qs = new URLSearchParams({ project_id: optionProject });
    if (canReadMembers) void listIssueMembers(qs, signal).then(
      value => { if (!signal.aborted) setMembers(value.items); }, () => {},
    );
    if (canReadMilestones) void listIssueMilestones(qs, signal).then(
      value => { if (!signal.aborted) setMsList(value.items); }, () => {},
    );
    return () => controller.abort();
  }, [optionProject, write, canReadMembers, canReadMilestones]);

  async function openDetail(it: Issue, preserve = false) {
    if (preserve) detailRequest.current?.abort();
    else clearDetail();
    const request = new AbortController();
    detailRequest.current = request;
    const { signal } = request;
    setSel(it); setDetailLoading(!preserve); setErr("");
    try {
      const [record, comments] = await Promise.all([
        getIssue(it, signal),
        canReadNotes ? listOptionalIssueNotes(it, signal) : Promise.resolve({ items: [] }),
      ]);
      if (signal.aborted) return false;
      setDetail(record); setNotes(comments.items);
      return true;
    } catch (error) {
      if (!signal.aborted) fail(error, "Git 이슈 상세를 불러오지 못했어요.");
      return false;
    } finally {
      if (!signal.aborted) setDetailLoading(false);
    }
  }
  function closeCreate() {
    setCreating(false); setFormError("");
    setCTitle(""); setCDesc(""); setCLabels("");
    setCAssignees([]); setCMilestone(""); setCDue("");
  }

  function closeEdit() {
    setEditing(false); setFormError("");
  }

  function failForm(error: unknown, message: string) {
    if ([401, 403, 404].includes((error as ApiError)?.status)) fail(error, message);
    else setFormError(message);
  }

  async function createIssue() {
    if (!write || busy || !cRepo || !cTitle.trim()) return;
    setBusy(true); setFormError("");
    try {
      const it = await createScmIssue({ project_id: cRepo, title: cTitle.trim(), description: cDesc || undefined, labels: cLabels || undefined, assignee_ids: cAssignees, milestone_id: cMilestone ? Number(cMilestone) : undefined, due_date: cDue || undefined });
      if (!active.current) return;
      closeCreate();
      const scope = "repo:" + cRepo;
      if (target !== scope) changeTarget(scope);
      else if (await openDetail(it)) { resetList(); void load(1); }
      if (active.current) onIssuesChanged?.();
    } catch (ex) {
      if (active.current) failForm(ex, "Git 이슈를 생성하지 못했어요.");
    } finally { setBusy(false); }
  }

  async function toggleState() {
    if (!write || busy || !detail) return;
    const action = detail.state === "opened" ? "close" : "reopen";
    setBusy(true); setErr("");
    try {
      await changeIssueState(detail, action);
      if (!active.current || !await openDetail(detail)) return;
      resetList();
      await load(page);
      if (active.current) onIssuesChanged?.();
    } catch (ex) {
      if (active.current) fail(ex, "이슈 상태를 바꾸지 못했어요.");
    } finally { setBusy(false); }
  }

  function startEdit() {
    if (!write || busy || !detail) return;
    setETitle(detail.title); setEDesc(detail.description || ""); setELabels(detail.labels.join(", "));
    setEAssignees(detail.assignee_ids || []);
    setEMilestone(detail.milestone_id ? String(detail.milestone_id) : "");
    setEDue(detail.due_date || "");
    setFormError(""); setEditing(true);
  }
  async function saveEdit() {
    if (!write || busy || !detail || !eTitle.trim()) return;
    setBusy(true); setFormError("");
    try {
      await updateIssue(detail, { title: eTitle.trim(), description: eDesc, labels: eLabels, assignee_ids: eAssignees, milestone_id: eMilestone ? Number(eMilestone) : 0, due_date: eDue });
      if (!active.current) return;
      if (await openDetail(detail, true)) { resetList(); await load(page); }
      closeEdit();
    } catch (ex) {
      if (active.current) failForm(ex, "이슈를 수정하지 못했어요.");
    } finally { setBusy(false); }
  }

  async function addNote() {
    if (!write || !canReadNotes || busy || !detail || !noteBody.trim()) return;
    setBusy(true); setErr(""); setFormError("");
    const signal = detailRequest.current?.signal;
    try {
      await createIssueNote(detail, noteBody.trim());
      if (signal?.aborted || !active.current) return;
      setNoteBody("");
      try {
        const n = await listIssueNotes(detail, signal);
        if (!signal?.aborted && active.current) setNotes(n.items);
      } catch (ex) {
        if (!signal?.aborted && active.current) fail(ex, "댓글은 등록했지만 목록을 새로 불러오지 못했어요.");
      }
      if (active.current) setCommenting(false);
    } catch (ex) {
      if (!signal?.aborted && active.current) failForm(ex, "댓글을 등록하지 못했어요.");
    } finally { setBusy(false); }
  }

  const localHref = scmUrl(detail?.web_url);
  const repoHref = localHref?.includes("/-/") ? localHref.split("/-/")[0] : null;
  const selectionClass = "w-full min-w-0";
  const badge = "rounded-lg bg-muted px-2 py-1 text-st11 text-body";
  if (!embedded && (!configured || !connected || !valid)) {
    return <section className="wm-settings text-t6 text-body">{err ? <Alert variant="destructive">{err}</Alert>
      : !configured ? "관리자가 Git 연동을 설정하지 않았어요."
      : "형상관리에서 유효한 개인 액세스 토큰을 연결해 주세요."}</section>;
  }
  return <div className="wm-settings grid min-w-0 gap-4">
    <div className="flex flex-wrap items-end gap-2">
      <form className="flex min-w-0 flex-1 flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); clearDetail(); resetList(); void load(1); }}>
        {!embedded && <label className="grid min-w-0 gap-1 text-st11">조회 대상
          <FieldSelect className={selectionClass} value={target} disabled={busy} onValueChange={changeTarget}>
            <Choice value="assigned_to_me">내게 할당됨(전체)</Choice>
            <Choice value="created_by_me">내가 생성함(전체)</Choice>
            {repos.map(r => <Choice key={r.project_id} value={"repo:" + r.project_id}>{r.path || r.name}</Choice>)}
            {target.startsWith("repo:") && !repos.some(r => "repo:" + r.project_id === target) && <Choice value={target}>현재 저장소</Choice>}
          </FieldSelect>
        </label>}
        <label className="grid min-w-0 gap-1 text-st11">이슈 상태
          <FieldSelect className={selectionClass} value={state} disabled={busy} onValueChange={changeState}>
            <Choice value="opened">열림</Choice><Choice value="closed">닫힘</Choice><Choice value="all">전체</Choice>
          </FieldSelect>
        </label>
        <label className="grid min-w-0 flex-1 basis-36 gap-1 text-st11">제목/내용 검색
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="제목/내용 검색" />
        </label>
        <Button type="submit" variant="outline" disabled={busy || loading}>검색</Button>
      </form>
      {write && <Button type="button" aria-haspopup="dialog" aria-expanded={creating} disabled={busy || editing} onClick={() => { setFormError(""); setCreating(true); }}>+ 새 이슈</Button>}
    </div>
    {err && <Alert variant="destructive">{err}</Alert>}
    {write && creating && <WorkspaceDialog title="새 Git 이슈" close={closeCreate} busy={busy}>
      <form aria-label="새 Git 이슈" className="grid min-w-0 gap-4" onSubmit={e => { e.preventDefault(); void createIssue(); }}>
        {!embedded && <label className="grid gap-1 text-st11">저장소
          <FieldSelect className={selectionClass} value={cRepo} onValueChange={nextValue => { setCRepo(nextValue); setCAssignees([]); setCMilestone(""); setCDue(""); }} disabled={busy}>
            <Choice value="">저장소 선택</Choice>
            {repos.map(r => <Choice key={r.project_id} value={r.project_id}>{r.path || r.name}</Choice>)}
          </FieldSelect>
        </label>}
        <IssueFields busy={busy} members={members} msList={msList} title={cTitle} setTitle={setCTitle} desc={cDesc} setDesc={setCDesc}
          labels={cLabels} setLabels={setCLabels} assignees={cAssignees} setAssignees={setCAssignees}
          milestone={cMilestone} setMilestone={setCMilestone} due={cDue} setDue={setCDue} />
        <p className="text-st11 text-body">작성하려면 토큰에 <code>api</code> 권한이 필요해요.</p>
        {formError && <Alert variant="destructive">{formError}</Alert>}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={closeCreate}>취소</Button>
          <Button type="submit" aria-busy={busy} disabled={busy || !cRepo || !cTitle.trim()}>이슈 생성</Button>
        </div>
      </form>
    </WorkspaceDialog>}
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
      <IssueList loading={loading} hasError={!!err} issues={issues} selectedId={sel?.id} totalPages={totalPages}
        page={page} nextPage={nextPage} busy={busy} creating={creating}
        onSelect={(issue) => { void openDetail(issue); detailRegion.current?.focus(); }}
        onPage={(next) => { clearDetail(); resetList(); void load(next); }} />
      <section ref={detailRegion} tabIndex={-1} aria-label="Git 이슈 상세" className="grid min-w-0 scroll-mt-20 gap-3 rounded-xl border bg-muted/35 p-3 sm:p-4 [overflow-wrap:anywhere]">
        {detailLoading ? <p role="status" className="text-st11">불러오는 중…</p>
          : !detail ? <p className="text-st11 text-body">목록에서 이슈를 선택해 주세요.</p>
          : <article className="grid min-w-0 gap-3">
            <p className="text-st11 text-body">{issueStateLabel(detail.state)} {detail.references}</p>
            <h3 className="text-t4 font-semibold">{localHref ? <a href={localHref} rel="noopener noreferrer" target="_blank" className="underline">
              {detail.title}<span aria-hidden="true"> ↗</span>
            </a> : detail.title}</h3>
            <div className="flex flex-wrap gap-2">
              {repoHref && <Button asChild variant="outline"><a href={repoHref} rel="noopener noreferrer" target="_blank">저장소 열기 ↗</a></Button>}
              {!embedded && <Button type="button" variant="outline" disabled={busy} onClick={() => changeTarget("repo:" + detail.project_id)}>이 저장소 이슈만 보기</Button>}
              {write && <>
                <Button type="button" variant="outline" disabled={busy || creating} onClick={toggleState}>{detail.state === "opened" ? "닫기" : "다시 열기"}</Button>
                <Button type="button" variant="outline" ref={editTrigger} aria-haspopup="dialog" disabled={busy || creating} onClick={startEdit}>수정</Button>
              </>}
            </div>
            <p className="flex flex-wrap gap-2 text-st11 text-body">
              {detail.author && <span>작성자 @{detail.author}</span>}
              {detail.assignees.length > 0 && <span>담당 {detail.assignees.map((u, i) => detail.assignee_names?.[i] ? detail.assignee_names[i] + " (@" + u + ")" : "@" + u).join(", ")}</span>}
              {detail.milestone && <span>마일스톤 {detail.milestone}</span>}
              {detail.due_date && <span>마감 {detail.due_date}</span>}
              <span>생성 {fmtDateTime(detail.created_at)}</span><span>갱신 {fmtDateTime(detail.updated_at)}</span>
            </p>
            {write && editing && <WorkspaceDialog title="Git 이슈 수정" close={closeEdit} busy={busy} returnTo={editTrigger}>
              <form aria-label="Git 이슈 수정" className="grid min-w-0 gap-3" onSubmit={e => { e.preventDefault(); if (eTitle.trim()) void saveEdit(); }}>
                <IssueFields busy={busy} members={members} msList={msList} title={eTitle} setTitle={setETitle} desc={eDesc} setDesc={setEDesc}
                  labels={eLabels} setLabels={setELabels} assignees={eAssignees} setAssignees={setEAssignees}
                  milestone={eMilestone} setMilestone={setEMilestone} due={eDue} setDue={setEDue} />
                {formError && <Alert variant="destructive">{formError}</Alert>}
                <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                  <Button type="button" variant="outline" disabled={busy} onClick={closeEdit}>취소</Button>
                  <Button type="submit" aria-busy={busy} disabled={busy || !eTitle.trim()}>저장</Button>
                </div>
              </form>
            </WorkspaceDialog>}
            {detail.labels.length > 0 && <ul className="m-0 flex list-none flex-wrap gap-2 p-0">{detail.labels.map(label => <li key={label} className={badge}>{label}</li>)}</ul>}
            <p className="whitespace-pre-wrap text-t6 text-body">{detail.description || "본문이 없어요."}</p>
            {canReadNotes && <div className="grid gap-2 border-t pt-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-st11 font-semibold">댓글 {notes.filter(note => !note.system).length}</h4>
                {write && <Button type="button" variant="outline" size="sm" aria-haspopup="dialog"
                  disabled={busy} onClick={() => { setFormError(""); setCommenting(true); }}>댓글 작성</Button>}
              </div>
              {notes.map(note => <div key={note.id} className="grid gap-1 border-b py-2">
                <p className="text-st11 text-body">{note.system ? "시스템" : "@" + note.author} · {fmtDateTime(note.created_at)}</p>
                <p className="whitespace-pre-wrap text-t6">{note.body}</p>
              </div>)}
              {write && commenting && <WorkspaceDialog title="Git 댓글 작성" busy={busy} close={() => setCommenting(false)}>
                <form className="grid min-w-0 gap-4" onSubmit={e => { e.preventDefault(); void addNote(); }}>
                  <p className="text-st10 font-semibold">{detail.title}</p>
                  <label className="grid min-w-0 gap-2 text-sm font-semibold">댓글 내용
                    <Textarea data-initial-focus className="min-h-28 resize-y font-normal" placeholder="댓글을 입력하세요"
                      rows={4} value={noteBody} onChange={e => setNoteBody(e.target.value)} disabled={busy} />
                  </label>
                  {formError && <Alert variant="destructive">{formError}</Alert>}
                  <div className="flex justify-end gap-2 border-t pt-4">
                    <Button type="button" variant="outline" disabled={busy} onClick={() => setCommenting(false)}>취소</Button>
                    <Button type="submit" aria-busy={busy} disabled={busy || !noteBody.trim()}>댓글 등록</Button>
                  </div>
                </form>
              </WorkspaceDialog>}
            </div>}
          </article>}
      </section>
    </div>
  </div>;
}
