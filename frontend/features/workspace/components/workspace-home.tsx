import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, SquarePen } from "lucide-react";

import WorkspaceIssueImport from "@/features/workspace/components/workspace-issue-import";
import type { CreateRelated, WorkRef } from "@/features/workspace/lib/work-relations";
import { projectHref, type WorkView } from "@/features/workspace/lib/work-navigation";
import { useWorkspaceTasks } from "@/features/task/hooks/use-workspace-tasks";
import WorkspaceTasks from "@/features/task/components/workspace-tasks";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HiddenRecords } from "@/features/workspace/components/hidden-records";
import { RecordFeed } from "@/features/workspace/components/record-feed";
import { useSpaceList } from "@/hooks/use-space-list";
import { kinds, type RecordItem } from "@/features/workspace/lib/record";
import { useFeatures } from "@/hooks/use-features";
import { workspaceHref, type WorkspaceTarget } from "@/lib/workspace-item";

export default function WorkspaceHome({ view, title, sourceLinks, workspaceId, workspaceName, personal, userId, role, target, projectId, inDialog }: {
  view: WorkView; title: ReactNode; sourceLinks: ReactNode; target?: WorkspaceTarget; projectId?: string; inDialog?: boolean;
  workspaceId: string; workspaceName: string; personal: boolean; userId: string; role: string;
}) {
  const base = "/workspaces/" + workspaceId;
  const { features } = useFeatures();
  const section = view === "journal" || view === "journalCalendar" ? "summary" : view === "issues" ? "issue" : view === "goals" ? "goal" : undefined;
  const allRecords = useSpaceList<RecordItem>(base + "/records", target ? target.kind !== "task" : !!section || view === "home");
  const allTasks = useWorkspaceTasks(workspaceId, target ? target.kind === "task" : !section);
  const client = useQueryClient();
  const [full, setFull] = useState(false);
  const overview = view === "home" && !target && !full;
  const [ownership, setOwnership] = useState("all");
  const canFilter = overview && !personal && role !== "guest";
  const filtered = !!projectId || (canFilter && ownership !== "all");
  function matches(item: { collection_id?: string | null; mine: boolean }) {
    if (projectId) return item.collection_id === projectId;
    return ownership === "mine" ? item.mine : !item.mine;
  }
  const records = filtered && allRecords.isSuccess
    ? { ...allRecords, data: allRecords.data.filter(matches) } : allRecords;
  const tasks = filtered && allTasks.isSuccess
    ? { ...allTasks, data: allTasks.data.filter(matches) } : allTasks;
  const [compose, setCompose] = useState<"record" | "task" | null>(null);
  useEffect(() => {
    // Recheck open panels after a feed refresh, including visibility changes.
    void client.invalidateQueries({ predicate: ({ queryKey: [key] }) =>
      typeof key === "string" && (key === base + "/overview" || key === base + "/inbox" ||
        key.startsWith(base + "/search?")) });
  }, [base, client, records.dataUpdatedAt, tasks.dataUpdatedAt]);
  const values = records.isSuccess ? records.data : [];
  const stats = !full ? [] : [
    { label: kinds.summary, value: records.isSuccess ? values.filter((record) => record.kind === "summary").length : null },
    { label: kinds.issue, value: records.isSuccess ? values.filter((record) => record.kind === "issue").length : null },
    { label: kinds.goal, value: records.isSuccess ? values.filter((record) => record.kind === "goal").length : null },
    { label: "할 일", value: tasks.isSuccess ? tasks.data.length : null },
  ];
  const readOnly = role === "guest";
  const [related, setRelated] = useState<{ kind: "task" | "issue" | "summary"; source: WorkRef } | null>(null);
  const createRelated: CreateRelated = (kind, source) => setRelated({ kind, source });
  const forms = { personal, userId, readOnly, workspaceId, target, projectId, createRelated, close: () => setCompose(null) };
  const sibling = related && {
    personal, userId, readOnly, workspaceId, relatedTo: related.source, projectId: related.source.collection_id ?? projectId,
    composing: true, composerOnly: true, compose: () => {}, close: () => setRelated(null),
  };
  const linkedForm = sibling && (related?.kind === "task"
    ? <WorkspaceTasks {...sibling} tasks={tasks} overview={false} calendarOnly={false} />
    : <RecordFeed {...sibling} base={base} records={records} section={related?.kind === "summary" ? "summary" : "issue"} overview={false} calendarOnly={false} />);
  const taskList = <WorkspaceTasks standalone={view === "tasks"} defaultToday={view === "home" && !target} overview={overview} calendarOnly={view === "calendar"} {...forms} tasks={tasks} composing={compose === "task"} compose={() => setCompose("task")} />;
  const feed = <RecordFeed overview={overview} calendarOnly={view === "journalCalendar"} section={section} {...forms} base={base} records={records} composing={compose === "record"} compose={() => setCompose("record")} />;
  const collection = target?.kind === "task"
    ? tasks.data?.find(task => task.id === target.id)?.collection_id
    : target && values.find(record => record.id === target.id && record.kind === target.kind)?.collection_id;
  if (target) return <>
    {!inDialog && <div className="mb-5 flex min-w-0 flex-wrap items-center justify-between gap-3">
      {title}
      <Button asChild variant="outline" size="sm">
        <a href={workspaceHref(workspaceId)}><ArrowLeft aria-hidden />이 공간의 업무 홈으로</a>
      </Button>
    </div>}
    <div className="grid min-w-0 gap-4">
      {target.kind === "task" ? taskList : feed}
      {collection && <a className="w-fit text-st11 font-medium text-accent-foreground underline-offset-4 hover:underline"
        href={projectHref(workspaceId, collection)}>소속 프로젝트 보기</a>}
    </div>
    {linkedForm}
  </>;
  const issueImport = !readOnly && features?.scm.connected && <WorkspaceIssueImport key={userId + base} base={base}
    name={personal ? "나의 공간" : workspaceName} userId={userId}
    refreshRecords={() => client.invalidateQueries({ queryKey: [base + "/records"], exact: true })} />;
  if (view !== "home") {
    const action = section ? "record" : "task";
    const label = section === "summary" ? "업무일지" : section === "issue" ? "이슈" : section === "goal" ? "목표" : "할 일";
    return <div className="wm-work-view flex min-w-0 flex-1 flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {title}
        {!readOnly && view !== "journalCalendar" && <div className="ml-auto flex flex-wrap gap-2">
          {section === "issue" && !projectId && issueImport}
          <Button aria-haspopup="dialog" aria-expanded={compose === action}
            className="h-11 px-4 sm:h-10" onClick={() => setCompose(action)}>
            <Plus aria-hidden />{label} 작성
          </Button>
        </div>}
      </div>
      {sourceLinks}
      {section ? feed : taskList}
      {linkedForm}
    </div>;
  }
  const homeView = full ? "full" : "overview";
  return (
    <Tabs value={homeView} onValueChange={value => setFull(value === "full")}
      data-overview={overview || undefined} className="wm-home grid min-w-0 gap-4">
      <section aria-label="이 공간의 업무 현황" className="@container">
        <div className="flex min-w-0 flex-col gap-4 @2xl:flex-row @2xl:items-center @2xl:justify-between">
          <div className="grid min-w-0 gap-2">
            {title}
            {!overview && <dl className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-t7 @sm:text-st11"
              aria-label="이 공간에서 볼 수 있는 항목">
              {stats.map(({ label, value }) => (
                <div key={label} className="flex items-baseline gap-1">
                  <dt className="text-body">{label}</dt>
                  <dd className="font-semibold tabular-nums" aria-label={value === null ? "확인하지 못함" : undefined}>{value ?? "—"}</dd>
                </div>
              ))}
            </dl>}
          </div>
          {!readOnly && <div className="grid grid-cols-2 gap-2 @2xl:shrink-0">
            <Button type="button" variant="outline" aria-haspopup="dialog" aria-expanded={compose === "record"}
              className="h-11 gap-2 px-4 text-body @2xl:h-10" onClick={() => setCompose("record")}>
              <SquarePen aria-hidden />기록 작성</Button>
            <Button type="button" aria-haspopup="dialog" aria-expanded={compose === "task"}
              className="h-11 gap-2 px-4 @2xl:h-10" onClick={() => setCompose("task")}>
              <Plus aria-hidden />할 일 작성</Button>
          </div>}
        </div>
      </section>
      <div className="wm-section-line flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <TabsList variant="line" aria-label="홈 보기" className="gap-5 pb-1 group-data-horizontal/tabs:h-12">
          <TabsTrigger value="overview" className="min-h-11">요약</TabsTrigger>
          <TabsTrigger value="full" className="min-h-11">전체 업무</TabsTrigger>
        </TabsList>
        {canFilter && <FieldSelect aria-label="조직 업무 요약 범위" className="mb-1 h-9 w-auto text-st11"
          value={ownership} onValueChange={setOwnership}>
          <Choice value="all">공간 전체</Choice>
          <Choice value="mine">내가 작성한 업무</Choice>
          <Choice value="shared">공유받은 업무</Choice>
        </FieldSelect>}
      </div>
      {/* Keep the shared task/feed subtree mounted when its presentation changes. */}
      <TabsContent value={homeView} className="wm-home-panel grid min-w-0 gap-5 lg:gap-6">
        {!overview && issueImport}
        <div className={overview ? "@container" : ""}>
          <div className={overview
            ? "wm-home-columns grid min-w-0 items-start gap-7 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @3xl:gap-8 @5xl:gap-12"
            : "grid min-w-0 gap-6 lg:gap-8"}>
            {taskList}
            {feed}
          </div>
        </div>
        {!overview && !personal && role !== "guest" && <HiddenRecords base={base} />}
      </TabsContent>
      {linkedForm}
      <TabsContent value={full ? "overview" : "full"} />
    </Tabs>
  );
}
