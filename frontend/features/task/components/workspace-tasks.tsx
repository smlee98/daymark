import { ScrollArea } from "@/components/ui/scroll-area";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Checkbox } from "@/components/ui/checkbox";
import { useEffect, useRef, useState } from "react";
import { Check, ListTodo, Pencil, RotateCcw } from "lucide-react";
import TaskAgenda from "@/features/task/components/task-agenda";
import TaskTable from "@/features/task/components/task-table";
import TaskTimeline from "@/features/task/components/task-timeline";
import TaskDashboard from "@/features/task/components/task-dashboard";
import { useTaskViews } from "@/features/task/hooks/use-task-views";
import { TaskToolbar } from "@/features/task/components/task-toolbar";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createTask, updateTask } from "@/features/task/api/tasks";
import type { useWorkspaceTasks } from "@/features/task/hooks/use-workspace-tasks";
import { workspaceHref, type WorkspaceTarget } from "@/lib/workspace-item";
import { SuccessNotice } from "@/components/shared/success-notice";
import { Alert } from "@/components/ui/alert";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { scopes, useWorkspaceVisibility } from "@/features/workspace/hooks/use-workspace-visibility";
import { WorkspaceVisibility } from "@/features/workspace/components/workspace-visibility";
import { ProjectField } from "@/features/workspace/components/project-field";
import { RelatedRecords } from "@/features/workspace/components/related-records";
import { WorkRelationPicker } from "@/features/workspace/components/work-relation-picker";
import { workRef, type CreateRelated, type WorkRef } from "@/features/workspace/lib/work-relations";

import { defaults, invalidRange, priorities, taskStatuses, type TaskProperties, type Task, type Update } from "@/features/task/lib/task";
import { TaskFields, TaskState } from "@/features/task/components/task-properties";
import TaskCalendar, { scheduledOn, todayISO } from "@/features/task/components/task-calendar";

export default function WorkspaceTasks({ workspaceId, personal, userId, readOnly, tasks, target, composing, compose, close, overview = false, calendarOnly = false,
  projectId, relatedTo, createRelated, defaultToday, composerOnly, standalone }: {
  projectId?: string; relatedTo?: WorkRef; createRelated?: CreateRelated; defaultToday?: boolean; composerOnly?: boolean; standalone?: boolean;
  target?: WorkspaceTarget; composing: boolean; compose: () => void; close: () => void;
  workspaceId: string; personal: boolean; userId: string; readOnly: boolean;
  tasks: ReturnType<typeof useWorkspaceTasks>; calendarOnly?: boolean; overview?: boolean;
}) {
  const [title, setTitle] = useState("");
  const [formDates, setDraft] = useState<TaskProperties>();
  const draft = formDates ?? (defaultToday ? { ...defaults, start_date: todayISO() } : defaults);
  const [collection, setCollection] = useState<string>();
  const collectionId = collection ?? relatedTo?.collection_id ?? projectId ?? "";
  const [edit, setEdit] = useState<{ original: Task; value: TaskProperties; collection: string } | null>(null);
  const control = useTaskViews(`wm:tasks:${userId}:${workspaceId}`);
  const view = calendarOnly ? "calendar" : control.view;
  const { settings } = control;
  const pendingOnly = settings.status === "pending";
  const board = !overview && !target && view === "board";
  const today = todayISO();
  const calendar = !overview && !target && view === "calendar";
  const [selected, setSelected] = useState(todayISO);
  const [undated, setUndated] = useState(false);
  function selectDate(day: string, noDate = false) {
    setSelected(day);
    setUndated(noDate);
  }
  const focusId = useRef<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  const base = "/workspaces/" + workspaceId;
  const client = useQueryClient();
  const visibility = useWorkspaceVisibility(base, personal, userId);
  const change = useMutation({
    mutationFn: (task: Update | null) => task
      ? updateTask(workspaceId, task)
      : createTask(workspaceId, { ...draft, title: title.trim(),
        visibility: visibility.scope, target_id: visibility.target || null,
        ...(collectionId ? { collection_id: collectionId } : {}),
        ...(relatedTo ? { related: [workRef(relatedTo)] } : {}) }),
    onSuccess: async (_, task) => {
      if (!task) {
        if (calendar && !scheduledOn(draft, undated ? null : selected)) {
          const date = draft.start_date ?? draft.due_date;
          selectDate(date ?? selected, !date);
        }
        finishComposer();
      }
      else if (!("done" in task.patch)) setEdit(null);
      await tasks.refetch();
      if (!task && relatedTo) await client.invalidateQueries({ queryKey: [base + "/records"], exact: true });
      if (task) focusId.current = ("done" in task.patch ? "toggle:" : "edit:") + task.id;
    },
  });
  const busy = change.isPending;
  useEffect(() => {
    if (busy || !focusId.current) return;
    const id = focusId.current;
    focusId.current = null;
    // A move remounts the action in another column. Don't steal focus after navigation.
    if (document.activeElement !== document.body) return;
    const action = Array.from(panel.current?.querySelectorAll<HTMLElement>("[data-task-action]") ?? [])
      .find(button => button.dataset.taskAction === id);
    (action ?? panel.current?.querySelector<HTMLButtonElement>('[role="radiogroup"] [role="radio"][aria-checked="true"]'))?.focus({ preventScroll: true });
  }, [busy]);
  const visible = tasks.isSuccess && !overview ? tasks.data.filter(task => target ? task.id === target.id : control.matches(task)) : [];
  const shown = calendar ? visible.filter(task => scheduledOn(task, undated ? null : selected)) : visible;
  const editing = !readOnly && edit && shown.some(row => row.id === edit.original.id && row.mine) ? edit : null;
  const patch = editing ? {
    ...Object.fromEntries(Object.entries(editing.value).filter(([key, value]) =>
      editing.original[key as keyof TaskProperties] !== value)),
    ...((editing.original.collection_id ?? "") !== editing.collection ? { collection_id: editing.collection || null } : {}),
  } : {};
  const canSave = editing && !busy && !invalidRange(editing.value) && Object.keys(patch).length > 0;
  function finishComposer() {
    close();
    setTitle("");
    setDraft(undefined);
    setCollection(undefined);
    visibility.reset();
  }
  function cancelEdit() {
    setEdit(null);
    change.reset();
  }
  function editor(task: Task) {
    if (readOnly || !task.mine) return null;
    return <Button type="button" variant={target ? "outline" : "ghost"} size={target ? "sm" : "icon"} data-task-action={"edit:" + task.id}
      className={target ? undefined : "size-10 shrink-0 text-muted-foreground @lg:size-9 hover:text-foreground"}
      aria-label={task.title + " 속성 수정"} title="속성 수정" aria-haspopup="dialog" disabled={busy} onClick={() => {
        change.reset();
        const { status, priority, start_date, due_date } = task;
        setEdit({ original: task, value: { status, priority, start_date, due_date }, collection: task.collection_id ?? "" });
      }}><Pencil aria-hidden />{target && "속성 수정"}</Button>;
  }
  function renderTask(task: Task) {
    const editable = !readOnly && task.mine;
    const action = task.done ? "다시 열기" : "완료";
    const toggle = () => change.mutate({ id: task.id, patch: { done: !task.done } });
    const titleLink = <span className={"min-w-0 text-st10 font-semibold break-keep [overflow-wrap:anywhere] " +
      (task.done ? "text-muted-foreground line-through" : "text-foreground")}>
      <a className="text-inherit underline-offset-4 hover:text-accent-foreground hover:underline"
        href={workspaceHref(workspaceId, { kind: "task", id: task.id })}>{task.title}</a>
    </span>;
    const priority = <span className={task.priority === "high" ? "font-semibold text-foreground" : "text-muted-foreground"}>
      우선순위 {priorities[task.priority]}
    </span>;
    const overdue = !task.done && task.due_date && task.due_date < today;
    const dueToday = !task.done && task.due_date === today;
    const dates = <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-t7 tabular-nums text-muted-foreground">
      {task.start_date && <span>시작 <time dateTime={task.start_date}>{task.start_date}</time></span>}
      {task.due_date && <span className={overdue ? "font-semibold text-destructive" : dueToday ? "font-semibold text-accent-foreground" : "text-body"}>
        {overdue ? "마감 지남" : dueToday ? "오늘 마감" : "마감"} <time dateTime={task.due_date}>{task.due_date}</time>
      </span>}
      {!task.start_date && !task.due_date && <span>날짜 미정</span>}
    </div>;

    if (target) return <li key={task.id} className="grid min-w-0 gap-5">
      <div className="grid min-w-0 gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-t7 text-body">
          <TaskState status={task.status} />
          {priority}
          {!personal && <span>{scopes[task.visibility]}</span>}
        </div>
        <h2 className="text-t3 font-semibold break-keep [overflow-wrap:anywhere]">{task.title}</h2>
        {dates}
      </div>
      {editable && <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant={task.done ? "outline" : "default"} disabled={busy}
          data-task-action={"toggle:" + task.id} onClick={toggle}>
          {task.done ? <RotateCcw aria-hidden /> : <Check aria-hidden />}{task.done ? action : "완료 처리"}
        </Button>
        {editor(task)}
        {task.done && createRelated && <Button variant="outline" size="sm" aria-haspopup="dialog"
          onClick={() => createRelated("summary", { ...task, kind: "task" })}>업무일지에 기록</Button>}
      </div>}
      {!!task.links?.length && <div className="grid gap-2 border-t pt-4">
        <h3 className="text-st11 font-semibold">연결된 기록</h3>
        <RelatedRecords items={task.links} label="연결된 기록" workspaceId={workspaceId} />
      </div>}
      {!readOnly && <div className="flex flex-wrap gap-2 border-t pt-4 empty:hidden">
        {createRelated && <Button type="button" variant="outline" size="sm" aria-haspopup="dialog"
          onClick={() => createRelated("issue", { ...task, kind: "task" })}>관련 이슈 만들기</Button>}
        {task.mine && <WorkRelationPicker base={base} item={{ ...task, kind: "task" }} links={task.links} />}
      </div>}
    </li>;

    if (board) return <li key={task.id} data-task-card className="grid min-w-0 gap-2 border-b border-border px-3 py-3 last:border-b-0">
      <div className="flex min-w-0 items-center justify-between gap-2">
        {titleLink}
        {editor(task)}
      </div>
      {dates}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-t7">
        {priority}
        <span className="text-muted-foreground">{scopes[task.visibility]}</span>
        <Button type="button" size="sm" variant="ghost" data-task-action={"toggle:" + task.id}
          className="ms-auto text-body" aria-label={task.title + " " + action} disabled={!editable || busy} onClick={toggle}>
          {task.done ? <RotateCcw aria-hidden /> : <Check aria-hidden />}{action}
        </Button>
      </div>
    </li>;

    return <li key={task.id} className="min-w-0 border-b py-3 last:border-b-0 hover:bg-muted/50 focus-within:bg-muted/50">
      <div className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)_auto] items-start gap-2 px-1 @xl:items-center [&>button]:-mt-2 @xl:[&>button]:mt-0">
        <label className="flex min-h-6 cursor-pointer items-center justify-center @xl:min-h-9">
          <Checkbox className="size-5 shrink-0" aria-label={task.title}
            data-task-action={"toggle:" + task.id} checked={task.done} disabled={!editable || busy} onCheckedChange={toggle} />
        </label>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 @2xl:grid-cols-[minmax(8rem,1.5fr)_minmax(9rem,1fr)_minmax(12rem,1.25fr)_minmax(2rem,auto)]">
          {titleLink}
          <div className="col-span-full flex flex-wrap gap-x-3 gap-y-1 text-t7 @2xl:col-span-1">
            <TaskState status={task.status} />
            {priority}
          </div>
          <div className="col-span-full @2xl:col-span-1">{dates}</div>
          <span className="col-start-2 row-start-1 justify-self-end text-t7 text-muted-foreground @2xl:col-auto @2xl:row-auto">{scopes[task.visibility]}</span>
        </div>
        {editor(task)}
      </div>
    </li>;
  }
  function column(status: TaskProperties["status"]) {
    const items = visible.filter(task => task.status === status);
    const heading = taskStatuses[status] + " " + items.length + "건";
    return <section aria-label={heading} className="flex min-w-0 flex-col overflow-hidden rounded-md border border-border">
      <h3 aria-label={heading} className="flex items-center justify-between gap-2 border-b bg-muted px-3 py-2 text-t6 font-semibold">
        <TaskState status={status} />
        <span className="text-t7 font-normal tabular-nums text-muted-foreground">{items.length}건</span>
      </h3>
      {items.length ? <ScrollArea className="wm-collection"><ul className="m-0 grid min-w-0 list-none p-0">{items.map(renderTask)}</ul></ScrollArea>
        : <Empty className="p-4"><EmptyDescription>할 일 없음</EmptyDescription></Empty>}
    </section>;
  }

  const composer = !readOnly && (!target || relatedTo) && composing && <WorkspaceDialog title="할 일 작성" close={close} busy={busy}>
    <form aria-label="할 일 등록" className="grid min-w-0 gap-4" onSubmit={(e) => {
      e.preventDefault();
      if (!busy && title.trim() && visibility.canSubmit && !invalidRange(draft)) change.mutate(null);
    }}>
      <FieldGroup className="min-w-0 gap-4">
        {relatedTo && <p className="text-st11 text-body [overflow-wrap:anywhere]">연결할 이슈: {relatedTo.title || "제목 없는 이슈"}</p>}
        <Field className="min-w-0 gap-2">
          <FieldLabel htmlFor="task-title">할 일 제목</FieldLabel>
          <Input placeholder="할 일을 입력하세요" id="task-title" data-initial-focus required maxLength={200} disabled={busy} value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <TaskFields value={draft} onChange={setDraft} disabled={busy} />
        {defaultToday && (draft.start_date || draft.due_date) &&
          <Button type="button" variant="ghost" size="sm" className="w-fit" disabled={busy}
            onClick={() => setDraft({ ...draft, start_date: null, due_date: null })}>날짜 미정으로 두기</Button>}
        <ProjectField base={base} userId={userId} value={collectionId} setValue={setCollection} disabled={busy} />
        <WorkspaceVisibility control={visibility} busy={busy} />
      </FieldGroup>
      {change.isError && change.variables === null && <Alert variant="destructive">변경하지 못했어요. 참여 상태와 공개 대상을 확인해 주세요.</Alert>}
      <div className="flex items-center justify-end gap-2 border-t pt-4">
        <Button type="button" variant="outline" disabled={busy} onClick={close}>닫기</Button>
        <Button type="submit" aria-busy={busy} disabled={busy || !title.trim() || !visibility.canSubmit || invalidRange(draft)}>할 일 추가</Button>
      </div>
    </form>
  </WorkspaceDialog>;
  if (composerOnly) return composer;

  return (
    <section ref={panel} className={"@container grid min-w-0 gap-4" + (calendarOnly || overview || target || standalone ? "" : " border-t border-border pt-6")}
      aria-label={target ? "할 일 정보" : overview ? "일정 요약" : calendarOnly ? "할 일 일정" : undefined} aria-labelledby={calendarOnly || overview || target ? undefined : "task-heading"}>
      {overview || target ? null : tasks.isSuccess
        ? <TaskToolbar hideHeading={standalone} control={control} calendarOnly={calendarOnly} count={visible.length} total={tasks.data.length}
          completed={visible.reduce((n, task) => n + Number(task.done), 0)} />
        : !calendarOnly && <h2 id="task-heading" className={standalone ? "sr-only" : "text-t4 font-semibold"}>할 일</h2>}
      {composer}
      {editing && <WorkspaceDialog title="할 일 속성 수정" close={cancelEdit} busy={busy}>
        <form className="grid min-w-0 gap-4" aria-label={editing.original.title + " 속성 수정"} onSubmit={event => {
          event.preventDefault();
          if (canSave) change.mutate({ id: editing.original.id, patch });
        }}>
          <p className="text-st10 font-semibold [overflow-wrap:anywhere]">{editing.original.title}</p>
          <TaskFields value={editing.value} onChange={value => setEdit({ ...editing, value })} disabled={busy} />
          <ProjectField base={base} userId={userId} value={editing.collection} setValue={collection => setEdit({ ...editing, collection })} disabled={busy} />
          {change.isError && <Alert variant="destructive">변경하지 못했어요. 참여 상태와 수정 권한을 확인한 뒤 다시 시도해 주세요.</Alert>}
          <div className="flex items-center justify-end gap-2 border-t pt-4">
            <Button type="button" variant="outline" disabled={busy} onClick={cancelEdit}>취소</Button>
            <Button type="submit" aria-busy={busy} disabled={!canSave}>변경 저장</Button>
          </div>
        </form>
      </WorkspaceDialog>}
      {overview && !composing && change.isSuccess && change.variables === null && <SuccessNotice>할 일을 추가했어요.</SuccessNotice>}
      {!editing && change.isError && change.variables !== null && <Alert variant="destructive">변경하지 못했어요. 참여 상태와 공개 대상을 확인해 주세요.</Alert>}
      {tasks.isError ? <Alert variant="destructive" className="grid justify-items-start gap-2">
        <p>할 일 목록을 불러오지 못했어요. 연결 상태와 공간 접근 권한을 확인해 주세요.</p>
        <Button variant="outline" onClick={() => tasks.refetch()}>할 일 다시 불러오기</Button>
      </Alert>
        : tasks.isPending ? <ListLoading>할 일을 불러오는 중이에요.</ListLoading>
        : overview ? <TaskAgenda tasks={tasks.data} personal={personal}
          onCreateForDay={readOnly || busy ? undefined : day => {
            setDraft({ ...draft, start_date: day, due_date: draft.due_date && draft.due_date < day ? null : draft.due_date });
            compose();
          }} workspaceId={workspaceId} readOnly={readOnly} busy={busy}
          toggle={task => change.mutate({ id: task.id, patch: { done: !task.done } })} />
        : !target && view === "table" ? <TaskTable tasks={visible} workspaceId={workspaceId}
          sort={settings.sort} onSort={sort => control.change({ sort })} editor={editor} />
        : !target && view === "timeline" ? <TaskTimeline tasks={visible} selected={selected} select={selectDate} workspaceId={workspaceId} />
        : !target && view === "dashboard" ? <TaskDashboard tasks={visible} workspaceId={workspaceId} />
        : calendar ? <TaskCalendar tasks={visible} selected={selected} undated={undated} select={selectDate}
          create={readOnly || busy ? undefined : day => {
            setDraft({ ...draft, start_date: day, due_date: day });
            compose();
          }}>
          {shown.length ? <ul className="m-0 min-w-0 list-none p-0">{shown.map(renderTask)}</ul>
            : <Empty className="min-h-24 p-4">
              <EmptyDescription role="status">{undated ? "날짜가 정해지지 않은 할 일이 없어요." :
                pendingOnly ? "이 날짜에 미완료 할 일이 없어요." : "이 날짜에 할 일이 없어요."}</EmptyDescription>
            </Empty>}
        </TaskCalendar>
        : !visible.length ? <EmptyList icon={ListTodo} message={target ? "할 일을 찾을 수 없거나 열람 권한이 없어요." :
            pendingOnly ? "미완료 할 일이 없어요." : tasks.data.length ? "조건에 맞는 할 일이 없어요." : projectId ? "이 프로젝트에 표시할 할 일이 없어요." : "이 공간에 표시할 할 일이 없어요."}>
          {!target && !tasks.data.length && !readOnly &&
            <Button type="button" variant="outline" onClick={compose}>첫 할 일 작성</Button>}
        </EmptyList>
        : target ? <ul className="m-0 min-w-0 list-none p-0">{visible.map(renderTask)}</ul>
        : board ? <div className={"wm-board grid min-w-0 items-start gap-3 " + (pendingOnly ? "@xl:grid-cols-2" : "@3xl:grid-cols-3")}>
          {column("open")}
          {column("in_progress")}
          {!pendingOnly && column("done")}
        </div>
        : <ScrollArea className="wm-collection"><ul className="m-0 min-w-0 list-none p-0">{visible.map(renderTask)}</ul></ScrollArea>}
    </section>
  );
}
