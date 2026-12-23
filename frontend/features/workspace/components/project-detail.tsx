import { useState, type MouseEventHandler, type ReactNode, type Ref } from "react";
import { ArrowLeft, ChevronRight, FolderKanban } from "lucide-react";

import { DatePicker } from "@/components/shared/date-picker";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { EmptyList } from "@/components/shared/list-state";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { Feedback, Resource } from "@/features/organization/components/management-forms";
import { AddMember } from "@/features/organization/components/workspace-groups";
import { useAction } from "@/features/organization/hooks/use-management";
import { projectStatuses as statuses, type Project, type Member } from "@/features/organization/types";
import { shift, todayISO } from "@/features/calendar/lib/schedule-date";
import { useWorkspaceTasks } from "@/features/task/hooks/use-workspace-tasks";
import WorkspaceHome from "@/features/workspace/components/workspace-home";
import type { Workspace } from "@/features/workspace/components/workspace-switcher";
import { workKinds, type RecordItem } from "@/features/workspace/lib/record";
import { projectHref, projectTabs, viewHref, type ProjectLocation, type ProjectTab } from "@/features/workspace/lib/work-navigation";
import { useSpaceList } from "@/hooks/use-space-list";
import { api } from "@/lib/api";
import { workspaceHref } from "@/lib/workspace-item";

type Follow = MouseEventHandler<HTMLAnchorElement>;

export function ProjectDetail({ space, project, userId, follow, headingRef }: {
  space: Workspace; project: ProjectLocation; userId: string; follow: Follow; headingRef?: Ref<HTMLHeadingElement>;
}) {
  const path = "/workspaces/" + space.id + "/projects";
  const query = useSpaceList<Project>(path);
  const canManage = space.role === "owner" || space.role === "admin";
  const { id, tab } = project;
  const refresh = async () => { await query.refetch(); };
  return <div className="wm-work-view flex min-w-0 flex-1 flex-col gap-4">
    <a href={viewHref(space.id, "projects")} onClick={follow}
      className="flex min-h-9 items-center gap-2 self-start text-st11 text-body hover:text-foreground">
      <ArrowLeft aria-hidden className="size-4" />프로젝트 목록
    </a>
    <Resource query={query}>{items => {
      const item = items.find(p => p.id === id);
      if (!item) return <EmptyList icon={FolderKanban} message="이 공간에서 열 수 없는 프로젝트예요." />;
      const participating = item.user_ids.includes(userId);
      return <>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 ref={headingRef} tabIndex={-1} className="min-w-0 break-keep text-t3 font-bold [overflow-wrap:anywhere] focus:outline-none sm:text-t2">{item.name}</h1>
          <span className="text-st11 text-body">{statuses[item.status]}</span>
        </div>
        <nav aria-label="프로젝트 메뉴" className="wm-section-line flex flex-wrap gap-x-4 sm:gap-x-6">
          {(Object.keys(projectTabs) as ProjectTab[]).map(key => (
            <a key={key} href={projectHref(space.id, id, key)} onClick={follow} aria-current={tab === key ? "page" : undefined}
              className="flex min-h-11 items-center border-b-2 border-transparent text-st11 font-medium text-body no-underline hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-accent-foreground">
              {projectTabs[key]}
            </a>
          ))}
        </nav>
        {tab === "settings" ? <div className={"grid min-w-0 items-start gap-8" + (space.kind === "organization" && space.role !== "guest" ? " lg:grid-cols-2" : " max-w-2xl")}>
          <ProjectSettings project={item} path={path} canManage={canManage} refresh={refresh} />
          {space.kind === "organization" && space.role !== "guest" &&
            <ProjectMembers project={item} space={space} canManage={canManage} path={path} refresh={refresh} />}
        </div> : !participating ? <EmptyList icon={FolderKanban} message="프로젝트에 참여하면 공개 범위에 따라 업무를 볼 수 있어요.">
          {canManage && <Button asChild variant="outline"><a onClick={follow} href={projectHref(space.id, id, "settings")}>구성원 관리</a></Button>}
        </EmptyList> : tab === "overview" ? <Overview space={space.id} project={item} follow={follow} />
          : <WorkspaceHome key={tab} view={tab} projectId={id} title={<h2 className="sr-only">{projectTabs[tab]}</h2>}
            sourceLinks={null} workspaceId={space.id} workspaceName={space.name} personal={space.kind === "personal"}
            userId={userId} role={space.role} />}
      </>;
    }}</Resource>
  </div>;
}

function Overview({ space, project, follow }: { space: string; project: Project; follow: Follow }) {
  const taskQuery = useWorkspaceTasks(space);
  const recordQuery = useSpaceList<RecordItem>("/workspaces/" + space + "/records");
  const tasks = taskQuery.isSuccess ? taskQuery.data.filter(item => item.collection_id === project.id) : [];
  const records = recordQuery.isSuccess ? recordQuery.data.filter(item => item.collection_id === project.id) : [];
  const issues = records.filter(item => item.kind === "issue");
  const openIssues = issues.filter(item => item.status === "open" || item.status === "in_progress");
  const done = tasks.filter(item => item.done).length;
  const percent = tasks.length ? Math.round(done * 100 / tasks.length) : 0;
  const today = todayISO();
  const dueSoon = tasks.flatMap(item => !item.done && item.due_date && item.due_date <= shift(today, 7)
    ? [{ ...item, due: item.due_date }] : []).sort((a, b) => a.due.localeCompare(b.due));
  const recent = [...tasks.map(t => ({ ...t, kind: "task" as const })), ...records].map(item => ({
    ...item, time: item.completed_at ?? item.activity_at,
  })).sort((a, b) => (b.time ? Date.parse(b.time) : 0) - (a.time ? Date.parse(a.time) : 0)).slice(0, 8);
  const empty = taskQuery.isSuccess && recordQuery.isSuccess && !tasks.length && !records.length;
  const href = (key: ProjectTab) => projectHref(space, project.id, key);

  return <>
    {project.description && <p className="max-w-prose whitespace-pre-wrap break-keep text-st11 leading-relaxed text-body [overflow-wrap:anywhere]">{project.description}</p>}
    {(project.start_date || project.due_date) && <dl className="flex flex-wrap gap-x-6 gap-y-2 text-st11">
      {project.start_date && <div className="flex gap-2"><dt className="text-body">시작일</dt><dd><time dateTime={project.start_date}>{project.start_date}</time></dd></div>}
      {project.due_date && <div className="flex gap-2"><dt className="text-body">마감일</dt><dd><time dateTime={project.due_date}>{project.due_date}</time></dd></div>}
    </dl>}
    {empty ? <EmptyList icon={FolderKanban} message="프로젝트에 등록된 업무가 없어요.">
      <Button asChild variant="outline"><a onClick={follow} href={href("tasks")}>할 일 보기</a></Button>
    </EmptyList> : <div className="grid min-w-0 items-start gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section aria-label="진행 현황" className="grid min-w-0 gap-4 border-t pt-4">
        <h2 className="text-t5 font-semibold">진행 현황</h2>
        <Resource query={taskQuery}>{() => <>
          <div className="grid gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-st11 text-body">할 일 <strong className="font-semibold tabular-nums text-foreground">{done}/{tasks.length}</strong> 완료</p>
              <OverviewLink href={href("tasks")} follow={follow}>할 일 전체</OverviewLink>
            </div>
            {!!tasks.length && <Progress aria-label="할 일 진행률" value={percent} aria-valuenow={percent} />}
          </div>
          {!!dueSoon.length && <div className="grid gap-1">
            <h3 className="text-st11 font-semibold">기한이 지났거나 7일 안에 마감되는 할 일 <span className="tabular-nums text-body">{dueSoon.length}</span></h3>
            <ul className="divide-y">
              {dueSoon.slice(0, 4).map(item => <li key={item.id}>
                <a href={workspaceHref(space, { kind: "task", id: item.id })} className="flex min-h-11 flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-st11 hover:text-accent-foreground">
                  <span className="min-w-32 flex-1 break-keep [overflow-wrap:anywhere]">{item.title}</span>
                  <time dateTime={item.due} className={item.due < today ? "text-destructive" : "text-body"}>
                    {item.due < today ? "기한 지남 · " + item.due : item.due === today ? "오늘 마감" : item.due}
                  </time>
                </a>
              </li>)}
            </ul>
          </div>}
        </>}</Resource>
        <Resource query={recordQuery}>{() => <div className="grid gap-1 border-t pt-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="text-st11 text-body">열린 이슈 <strong className="font-semibold tabular-nums text-foreground">{openIssues.length}</strong>건</p>
            <OverviewLink href={href("issues")} follow={follow}>이슈 전체</OverviewLink>
          </div>
          {!!openIssues.length && <ul className="divide-y">
            {openIssues.slice(0, 3).map(item => <li key={item.id}>
              <a href={workspaceHref(space, item)} className="flex min-h-11 items-center py-2 text-st11 break-keep [overflow-wrap:anywhere] hover:text-accent-foreground">{item.title || "제목 없음"}</a>
            </li>)}
          </ul>}
        </div>}</Resource>
      </section>
      <section aria-label="최근 활동" className="grid min-w-0 gap-2 border-t pt-4">
        <h2 className="text-t5 font-semibold">최근 활동</h2>
        {!taskQuery.isSuccess || !recordQuery.isSuccess
          ? <p className="text-st11 text-body">확인된 활동만 표시해요.</p> : null}
        {!!recent.length && <ul className="divide-y">
          {recent.map(item => <li key={item.kind + ":" + item.id}>
            <a href={workspaceHref(space, item)} className="grid min-h-11 gap-1 py-2 hover:text-accent-foreground sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-4">
              <span className="min-w-0 break-keep text-st11 [overflow-wrap:anywhere]">{item.title || "제목 없음"}</span>
              <span className="flex items-baseline gap-2 text-t7 text-muted-foreground">
                <span>{item.kind === "summary" ? "업무일지" : workKinds[item.kind]}</span>
                {item.time && <time dateTime={item.time}>
                  {item.completed_at ? ({ issue: "해결", goal: "달성" } as Record<string, string>)[item.kind] ?? "완료" : "등록"}
                  {" · " + new Date(item.time).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}
                </time>}
              </span>
            </a>
          </li>)}
        </ul>}
      </section>
    </div>}
  </>;
}

function OverviewLink({ href, follow, children }: { href: string; follow: Follow; children: ReactNode }) {
  return <a className="inline-flex min-h-11 shrink-0 items-center gap-1 text-st11 text-body hover:text-accent-foreground" href={href} onClick={follow}>
    {children}<ChevronRight className="size-4" aria-hidden />
  </a>;
}

type SettingsProps = { project: Project; canManage: boolean; path: string; refresh: () => Promise<void> };

function ProjectSettings({ project, canManage, path, refresh }: SettingsProps) {
  const [draft, setDraft] = useState(project);
  const { run, feedback, busy, clearFeedback } = useAction();
  const invalid = !!draft.start_date && !!draft.due_date && draft.start_date > draft.due_date;
  function change(patch: Partial<Project>) {
    clearFeedback();
    setDraft({ ...draft, ...patch });
  }
  return <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={event => {
    event.preventDefault();
    if (!canManage || !draft.name.trim() || invalid) return;
    void run(async () => {
      const { name, status, description, start_date, due_date } = draft;
      const saved = await api<Project>(path + "/" + project.id, {
        method: "PATCH", body: JSON.stringify({ name: name.trim(), description: description?.trim() || null, status, start_date, due_date }),
      });
      setDraft(saved);
      await refresh();
    }, "프로젝트 설정을 저장했어요.");
  }}>
    <h2 className="text-t5 font-semibold">기본 정보</h2>
    <fieldset className="grid min-w-0 gap-4" disabled={!canManage || busy}>
      <Field>
        <FieldLabel htmlFor="project-name">프로젝트 이름</FieldLabel>
        <Input required id="project-name" maxLength={100} value={draft.name} onChange={e => change({ name: e.target.value })} />
      </Field>
      <Field>
        <FieldLabel htmlFor="project-description">설명</FieldLabel>
        <Textarea id="project-description" maxLength={2000} value={draft.description ?? ""} onChange={e => change({ description: e.target.value })} />
      </Field>
      <Field>
        <FieldLabel htmlFor="project-status">프로젝트 상태</FieldLabel>
        <FieldSelect id="project-status" disabled={!canManage || busy} value={draft.status}
          onValueChange={status => change({ status: status as Project["status"] })}>
          {Object.entries(statuses).map(([key, label]) => <Choice key={key} value={key}>{label}</Choice>)}
        </FieldSelect>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {(["start_date", "due_date"] as const).map(field => {
          const label = field === "start_date" ? "시작일" : "마감일";
          return <Field key={field} data-invalid={invalid || undefined}>
            <FieldLabel htmlFor={"project-" + field}>{label}</FieldLabel>
            <DatePicker id={"project-" + field} label={label} value={draft[field] ?? ""} disabled={!canManage || busy}
              aria-invalid={invalid} onChange={date => change({ [field]: date || null })} />
          </Field>;
        })}
      </div>
      {invalid && <FieldError>마감일은 시작일보다 빠를 수 없어요.</FieldError>}
      {canManage && <Button className="justify-self-start" type="submit" disabled={busy || invalid || !draft.name.trim()}>설정 저장</Button>}
    </fieldset>
    <Feedback value={feedback} />
  </form>;
}

function ProjectMembers({ space, project, canManage, path, refresh }: SettingsProps & { space: Workspace }) {
  const members = useSpaceList<Member>("/workspaces/" + space.id + "/members");
  return <section className="grid min-w-0 gap-3">
    <h2 className="text-t5 font-semibold">프로젝트 구성원</h2>
    <p className="text-st11 text-body">구성원에게도 각 업무의 공개 범위에 따라 내용이 표시돼요.</p>
    <Resource query={members}>{users => {
      const joined = users.filter(member => project.user_ids.includes(member.user_id));
      return <>
      {!joined.length ? <EmptyList icon={FolderKanban} message="아직 참여 중인 구성원이 없어요." /> : <ul className="divide-y border-y">
        {joined.map(member => <li key={member.user_id} className="py-3 [overflow-wrap:anywhere]">{member.name}</li>)}
      </ul>}
      {canManage && <AddMember group={project} path={path}
        users={users.filter(member => !project.user_ids.includes(member.user_id))} refresh={refresh} />}
      </>;
    }}</Resource>
  </section>;
}
