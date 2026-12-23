import dynamic from "next/dynamic";
import { todayISO } from "@/features/calendar/lib/schedule-date";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useId, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, CircleCheck, ClipboardList, Flag, MessageSquareWarning, Search } from "lucide-react";

import { scopes, useWorkspaceVisibility } from "@/features/workspace/hooks/use-workspace-visibility";
import { JournalImport, JOURNAL_IMPORT_LIMIT } from "@/features/workspace/components/journal-import";
import { ProjectField } from "@/features/workspace/components/project-field";
import { WorkRelationPicker } from "@/features/workspace/components/work-relation-picker";
import { WorkspaceVisibility } from "@/features/workspace/components/workspace-visibility";
import { Alert } from "@/components/ui/alert";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { useConfirmation } from "@/components/shared/confirmation";
import { ViewFilter } from "@/components/shared/view-filter";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/shared/date-picker";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Item, ItemActions, ItemContent, ItemGroup } from "@/components/ui/item";
import { Textarea } from "@/components/ui/textarea";
import { HiddenAction } from "@/features/workspace/components/hidden-records";
import { ListProblem } from "@/features/workspace/components/list-problem";
import { RecordHighlights } from "@/features/workspace/components/record-highlights";
import { RecordHistory } from "@/features/workspace/components/record-history";
import { RecordRecipients, StopSharing } from "@/features/workspace/components/record-sharing";
import { RelatedRecords } from "@/features/workspace/components/related-records";
import type { useSpaceList } from "@/hooks/use-space-list";
import { errorText } from "@/features/workspace/lib/error-text";
import { workRef, type CreateRelated, type WorkRef } from "@/features/workspace/lib/work-relations";
import { workKinds, kinds, recordKey, type Kind, type RecordItem } from "@/features/workspace/lib/record";
import { api } from "@/lib/api";
import { workspaceHref, type WorkspaceTarget } from "@/lib/workspace-item";

const JournalCalendar = dynamic(() => import("@/features/calendar/components/work-calendar")
  .then(module => module.WorkspaceJournalCalendar), { loading: () => <ListLoading>캘린더를 불러오는 중이에요.</ListLoading> });

const kindIcons = { summary: ClipboardList, issue: MessageSquareWarning, goal: Flag };
const sectionNames = { summary: "업무일지", issue: "이슈", goal: "목표" };
const emptySubjects = { summary: "업무일지가", issue: "이슈가", goal: "목표가" };
const recordFilters = [["all", "전체"], ["mine", "내 기록"], ["favorite", "즐겨찾기만"]] as const;
const feedFilters = [["all", "전체"], ["summary", kinds.summary], ["issue", kinds.issue], ["goal", kinds.goal],
  recordFilters[1], recordFilters[2]] as const;

const labels: Record<string, string> = {
  recorded: "기록됨", open: "진행 중", in_progress: "진행 중", resolved: "해결", closed: "닫힘",
  active: "진행 중", achieved: "달성", dropped: "중단",
};

export function RecordFeed({ base, personal, userId, records, readOnly, workspaceId, target, composing, compose, close, section, overview = false, calendarOnly = false,
  projectId, relatedTo, createRelated, composerOnly }: {
  projectId?: string; relatedTo?: WorkRef; createRelated?: CreateRelated; composerOnly?: boolean;
  compose: () => void; calendarOnly?: boolean; overview?: boolean;
  workspaceId: string; target?: WorkspaceTarget; section?: Kind; composing: boolean; close: () => void;
  base: string; personal: boolean; userId: string; readOnly: boolean;
  records: ReturnType<typeof useSpaceList<RecordItem>>;
}) {
  const { ask, dialog } = useConfirmation();
  const client = useQueryClient();
  const [draftKind, setKind] = useState<Kind>("summary");
  const kind = section ?? draftKind;
  const journalSource = kind === "summary" ? relatedTo : undefined;
  const sectionName = section && sectionNames[section];
  const Collection = target ? "div" : ScrollArea;
  const TitleTag = section || target ? "h2" : "h3";
  const [date, setDate] = useState(() => journalSource
    ? journalSource.completed_at ? fmtDateTime(journalSource.completed_at).slice(0, 10) : todayISO()
    : "");
  const [body, setBody] = useState("");
  const [title, setTitle] = useState(() => journalSource?.title?.slice(0, 200) ?? "");
  const [collection, setCollection] = useState<string>();
  const collectionId = collection ?? relatedTo?.collection_id ?? projectId ?? "";
  const [beforeImport, setBeforeImport] = useState("");
  const [imported, setImported] = useState<WorkRef[]>([]);
  const [publishTitles, setPublishTitles] = useState(false);
  const [filter, setFilter] = useState<(typeof feedFilters)[number][0]>("all");
  const [search, setSearch] = useState("");
  const query = search.trim().normalize().toLowerCase();
  const filtered = filter !== "all" || !!query;
  function resetFilters() {
    setFilter("all");
    setSearch("");
  }
  const [completing, setCompleting] = useState<string | null>(null);
  const visibility = useWorkspaceVisibility(base, personal, userId);
  const sources = journalSource ? [journalSource, ...imported] : imported;
  const confirmShare = visibility.scope !== "private" && sources.length > 0;
  const related = kind === "summary" ? sources.map(workRef) : relatedTo ? [workRef(relatedTo)] : [];
  const path = base + "/records";
  const refresh = async () => { await records.refetch(); };
  const change = useMutation({
    mutationFn: (action: { id: string; kind: Exclude<Kind, "summary">; done: boolean; resolution?: string } | null) => action
      ? api(path + "/" + action.id + "?kind=" + action.kind, {
        method: "PATCH", body: JSON.stringify({ done: action.done, resolution: action.resolution }),
      })
      : api(path, { method: "POST", body: JSON.stringify({
        kind, title: title.trim(), body: body.trim() || null, date: date || null,
        visibility: visibility.scope, target_id: visibility.target || null,
        ...(collectionId ? { collection_id: collectionId } : {}),
        ...(related.length ? { related } : {}),
      }) }),
    onSuccess: async (_, action) => {
      if (!action) {
        finishComposer();
        resetFilters();
        if (related.some(item => item.kind === "task")) {
          await client.invalidateQueries({ queryKey: [base + "/tasks"], exact: true });
        }
      }
      await records.refetch();
      setCompleting(null);
    },
  });
  const busy = change.isPending;
  function finishComposer() {
    setBeforeImport("");
    setTitle(""); setBody(""); setDate(""); setImported([]); setPublishTitles(false); setCollection(undefined);
    visibility.reset();
    close();
  }
  function importWork(items: WorkRef[]) {
    if (items.length + sources.length > JOURNAL_IMPORT_LIMIT) return false;
    const excerpt = items.map(item => "- " + workKinds[item.kind] + ": " + (item.title || "제목 없는 기록")).join("\n");
    const next = body.trimEnd() ? body.trimEnd() + "\n\n" + excerpt : excerpt;
    if (next.length > 10000) return false;
    if (!imported.length) setBeforeImport(body);
    setBody(next);
    setImported(previous => [...previous, ...items]);
    setPublishTitles(false);
    return true;
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!readOnly && !busy && title.trim() && visibility.canSubmit && (!confirmShare || publishTitles)) change.mutate(null);
  }
  const scopedRecords = records.isSuccess ? section ? records.data.filter(record => record.kind === section) : records.data : [];
  const visible = overview ? [] : scopedRecords.filter((record) => {
    if (target) return record.id === target.id && record.kind === target.kind;
    if (query && ![record.title, record.body].some(text => text?.normalize().toLowerCase().includes(query))) return false;
    if (filter === "mine") return record.mine;
    if (filter === "favorite") return record.history?.favorite;
    return filter === "all" || record.kind === filter;
  });
  const composer = !readOnly && (!target || relatedTo) && composing && <WorkspaceDialog title={(sectionName ?? "기록") + " 작성"} close={close} busy={busy}>
    <form aria-label="새 기록 등록" aria-busy={busy} onSubmit={save} className="grid min-w-0 gap-4">
      <FieldGroup className="min-w-0 gap-4">
        {relatedTo && <p className="text-st11 text-body [overflow-wrap:anywhere]">연결할 {workKinds[relatedTo.kind]}: {relatedTo.title || "제목 없음"}</p>}
        <Field className="min-w-0 gap-2">
          <FieldLabel htmlFor="record-title">기록 제목</FieldLabel>
          <Input id="record-title" data-initial-focus placeholder="제목을 입력하세요" required maxLength={200} value={title} disabled={busy}
            onChange={(event) => setTitle(event.target.value)} />
        </Field>
        {(!section || kind !== "issue") && <FieldGroup className={section || kind === "issue" ? "min-w-0" : "grid min-w-0 gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,8.5rem),1fr))]"}>
          {!section && <Field className="min-w-0 gap-2">
            <FieldLabel htmlFor="record-kind">기록 유형</FieldLabel>
            <FieldSelect id="record-kind" value={kind} disabled={busy || imported.length > 0}
              onValueChange={nextValue => { setKind(nextValue as Kind); setDate(""); }}>
              {Object.entries(kinds).map(([key, text]) => <Choice key={key} value={key}>{text}</Choice>)}
            </FieldSelect>
          </Field>}
          {kind !== "issue" && <Field className="min-w-0 gap-2">
            <FieldLabel htmlFor="record-date">{kind === "summary" ? "업무 날짜 (선택)" : "목표 날짜 (선택)"}</FieldLabel>
            <DatePicker id="record-date" label={kind === "summary" ? "업무 날짜" : "목표 날짜"}
              value={date} disabled={busy} onChange={setDate} />
          </Field>}
        </FieldGroup>}
        <Field className="min-w-0 gap-2">
          <FieldLabel htmlFor="record-body">내용 (선택)</FieldLabel>
          <Textarea id="record-body" rows={4} className="min-h-24 resize-y" maxLength={10000} value={body} disabled={busy}
            onChange={(event) => setBody(event.target.value)} />
        </Field>
        {kind === "summary" && <JournalImport base={base} projectId={projectId} imported={sources} onImport={importWork} disabled={busy} />}
        {!!imported.length && <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-st11 text-body">저장하면 원본 업무 {sources.length}건과 연결돼요.</p>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={async () => {
            if (!await ask("불러온 업무와 이후에 수정한 본문을 지우고, 처음 불러오기 전 내용으로 되돌릴까요?")) return;
            setBody(beforeImport); setImported([]); setPublishTitles(false);
          }}>불러오기 전으로 되돌리기</Button>
        </div>}
        <ProjectField base={base} userId={userId} value={collectionId} setValue={setCollection} disabled={busy} />
        <WorkspaceVisibility control={{ ...visibility, selectScope: scope => { visibility.selectScope(scope); setPublishTitles(false); } }} busy={busy} />
        {confirmShare && <label className="flex cursor-pointer items-start gap-2 text-st11 text-body">
          <Checkbox checked={publishTitles} disabled={busy} className="mt-0.5 shrink-0"
            onCheckedChange={checked => setPublishTitles(checked === true)} />
          불러온 업무 제목이 일지의 공개 대상에게도 보이는 것을 확인했어요.
        </label>}
      </FieldGroup>
      {change.isError && change.variables === null && <Alert variant="destructive">{errorText(change.error, "기록을 저장하지 못했어요.")}</Alert>}
      <div className="flex items-center justify-end gap-2 border-t pt-4">
        <Button type="button" variant="outline" disabled={busy} onClick={close}>닫기</Button>
        <Button type="submit" aria-busy={busy} disabled={busy || !title.trim() || !visibility.canSubmit || (confirmShare && !publishTitles)}>기록 추가</Button>
      </div>
    </form>
  </WorkspaceDialog>;
  if (composerOnly) return <>{composer}{dialog}</>;

  return (
    <section aria-labelledby={section || overview || target ? undefined : "records-heading"} aria-label={target ? "업무 기록 · 이슈 · 목표" : overview ? "기록 요약" : sectionName && sectionName + " 목록"}
      className={overview ? "min-w-0 border-t pt-6 @3xl:border-t-0 @3xl:border-l @3xl:pt-0 @3xl:pl-8 @5xl:pl-12" : section || target ? "@container grid min-w-0 gap-4" : "@container grid min-w-0 gap-4 border-t pt-6"}>
      {dialog}
      {!overview && !section && !target && <header className="min-w-0">
        <h2 id="records-heading" className="text-t4 font-semibold">업무 기록 · 이슈 · 목표</h2>
      </header>}
      {composer}
      {!completing && change.isError && change.variables !== null && <Alert variant="destructive">{errorText(change.error, "기록을 저장하지 못했어요.")}</Alert>}
      {records.isError ? <ListProblem message="기록을 불러오지 못했어요." retry={() => void records.refetch()} /> :
        records.isPending ? <ListLoading>기록을 불러오는 중이에요.</ListLoading> :
        overview ? <RecordHighlights personal={personal} records={scopedRecords} workspaceId={workspaceId} /> :
        calendarOnly ? <JournalCalendar entries={scopedRecords.map(record => ({
          id: record.id, title: record.title, date: record.date, href: workspaceHref(workspaceId, record),
        }))} onCreate={readOnly ? undefined : iso => { setDate(iso); compose(); }} /> : <>
          {!target && scopedRecords.length > 0 && (
            <div className="flex min-w-0 flex-col gap-3 @2xl:flex-row @2xl:items-center @2xl:justify-between">
              <ViewFilter label={section ? "기록 필터" : "기록 유형으로 보기"} value={filter}
                choices={section ? recordFilters : feedFilters} onValueChange={setFilter}
                className="grid grid-cols-3 sm:w-full @xl:flex @xl:w-fit @2xl:shrink-0" />
              <InputGroup className="min-w-0 @2xl:max-w-xs">
                <InputGroupInput type="search" aria-label="기록 검색" placeholder="제목 또는 본문 검색"
                  value={search} onChange={event => setSearch(event.target.value)} />
                <InputGroupAddon><Search aria-hidden /></InputGroupAddon>
                <InputGroupAddon align="inline-end">
                  <span role="status" className="text-t7 tabular-nums">{visible.length}건</span>
                </InputGroupAddon>
              </InputGroup>
            </div>
          )}
          {!visible.length ? <EmptyList icon={kindIcons[section ?? "summary"]} message={target ? "기록을 찾을 수 없거나 열람 권한이 없어요." :
              filtered ? "조건에 맞는 기록이 없어요." : (projectId ? "이 프로젝트에 표시할 " : "이 공간에 표시할 ") + (section ? emptySubjects[section] : "기록이") + " 없어요."}>
            {!target && (filtered ?
              <Button type="button" variant="outline" onClick={resetFilters}>모든 기록 보기</Button> :
              !readOnly && !section && <Button type="button" variant="outline" onClick={compose}>첫 기록 작성</Button>)}
          </EmptyList> : (
            <Collection className={target ? "min-w-0" : "wm-collection"}>
              <ItemGroup className="min-w-0 gap-0 wm-item-rows">
                {visible.map((record) => {
                  const name = record.title || "제목 없는 기록";
                  const done = ["resolved", "achieved"].includes(record.status);
                  const Icon = kindIcons[record.kind];
                  const open = completing === recordKey(record);
                  return <Item key={recordKey(record)} role="listitem" className="min-w-0 px-0 py-5 first:pt-1 last:pb-0">
                    <ItemContent className="min-w-0 gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-t7 text-muted-foreground">
                        {!section && !target && <span className="inline-flex items-center gap-2 font-medium text-body">
                          <Icon className="size-4" aria-hidden />{kinds[record.kind]}
                        </span>}
                        {record.kind !== "summary" && <span className={done ? "inline-flex items-center gap-1 text-muted-foreground" : "text-accent-foreground"}>
                          {done && <CircleCheck className="size-4" aria-hidden />}{labels[record.status] ?? "기록됨"}
                        </span>}
                        {record.legacy && <span>이전 기록</span>}
                        {record.date && <time dateTime={record.date} className="inline-flex items-center gap-1.5 tabular-nums">
                          <CalendarDays size={14} aria-hidden />{record.date}
                        </time>}
                        {(!personal || !target) && <span className="ml-auto">{scopes[record.visibility]}</span>}
                      </div>
                      <TitleTag className={target ? "text-t3 font-semibold [overflow-wrap:anywhere]" : "text-t5 font-semibold [overflow-wrap:anywhere]"}>{target ? name :
                        <a className="text-inherit no-underline hover:text-primary hover:underline hover:underline-offset-4" href={workspaceHref(workspaceId, record)}>{name}</a>}</TitleTag>
                      {record.body && <p className={target
                        ? "max-w-prose whitespace-pre-wrap text-t6 leading-7 text-body [overflow-wrap:anywhere]"
                        : "line-clamp-2 whitespace-pre-wrap text-t6 text-body [overflow-wrap:anywhere]"}>{record.body}</p>}
                      {!!record.links?.length && (
                        <div className="grid gap-1 border-l pl-3">
                          <p className="text-st11 font-semibold text-body">연결된 기록</p>
                          <RelatedRecords items={record.links} label="연결된 기록" workspaceId={workspaceId} />
                        </div>
                      )}
                      {record.resolution && <div className="min-w-0 border-l pl-3 text-st11 text-body">
                        <p className="font-semibold">{record.kind === "issue" ? "해결 내용" : "달성 내용"}</p>
                        <p className="whitespace-pre-wrap break-words">{record.resolution}</p>
                      </div>}
                      <ItemActions className="w-full min-w-0 flex-wrap gap-1 pt-1 empty:hidden">
                        {target && !readOnly && record.mine && record.kind === "issue" && done && createRelated &&
                          <Button type="button" variant="outline" size="sm" aria-haspopup="dialog"
                            onClick={() => createRelated("summary", record)}>업무일지에 기록</Button>}
                        {target && !readOnly && record.mine && <RecordProject userId={userId} base={base} record={record} refresh={refresh} />}
                        {target && !readOnly && record.mine && record.kind !== "goal" &&
                          <WorkRelationPicker base={base} item={record} links={record.links} />}
                        {target && !readOnly && record.kind === "issue" && createRelated &&
                          <Button type="button" variant="outline" size="sm" aria-haspopup="dialog"
                            onClick={() => createRelated("task", record)}>관련 할 일 만들기</Button>}
                        <RecordHistory ask={ask} record={record} path={path} userId={userId} readOnly={readOnly}
                          refresh={refresh} />
                        {!personal && !readOnly && record.mine && ["private", "user"].includes(record.visibility) &&
                          <RecordRecipients ask={ask} record={record} base={base} userId={userId}
                            refresh={refresh} />}
                        {!readOnly && record.mine && record.legacy && record.visibility === "user" && (
                          <StopSharing ask={ask} record={record} path={path} refresh={refresh} />
                        )}
                        {!personal && !readOnly && !record.mine && record.visibility === "user" &&
                          <HiddenAction base={base} record={record} hidden />}
                        {!readOnly && (record.mine || (!done && record.can_complete)) &&
                          record.kind !== "summary" && !["closed", "dropped"].includes(record.status) && (
                          <CompletionControl record={record} done={done} busy={busy} open={open}
                            error={open && change.isError ? errorText(change.error, "기록을 저장하지 못했어요.") : ""}
                            onOpenChange={next => { change.reset(); setCompleting(next ? recordKey(record) : null); }}
                            commit={(resolution) => change.mutate({
                              id: record.id, kind: record.kind as Exclude<Kind, "summary">, done: !done, resolution,
                            })} />
                        )}
                      </ItemActions>
                    </ItemContent>
                  </Item>;
                })}
              </ItemGroup>
            </Collection>
          )}
        </>}
    </section>
  );
}

function RecordProject({ base, userId, record, refresh }: { base: string; userId: string; record: RecordItem; refresh: () => Promise<void> }) {
  const [collection, setCollection] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const save = useMutation({
    mutationFn: (next: string) => api(base + "/records/" + record.id + "?kind=" + record.kind, {
      method: "PATCH", body: JSON.stringify({ collection_id: next || null }),
    }),
    onSuccess: async () => { await refresh(); setCollection(undefined); },
  });
  function close() {
    save.reset();
    setCollection(undefined);
  }
  return <>
    <Button type="button" variant="outline" size="sm" ref={trigger} aria-haspopup="dialog"
      onClick={() => setCollection(record.collection_id ?? "")}>프로젝트 분류 변경</Button>
    {collection !== undefined && <WorkspaceDialog title="프로젝트 분류 변경" close={close} busy={save.isPending} returnTo={trigger}>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault();
        if (!save.isPending && collection !== (record.collection_id ?? "")) save.mutate(collection);
      }}>
        <ProjectField base={base} userId={userId} value={collection} setValue={setCollection} disabled={save.isPending} requiredChange />
        {save.isError && <Alert variant="destructive">{errorText(save.error, "프로젝트를 변경하지 못했어요.")}</Alert>}
        <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
          <Button type="button" variant="outline" disabled={save.isPending} onClick={close}>취소</Button>
          <Button type="submit" disabled={save.isPending || collection === (record.collection_id ?? "")}>변경 저장</Button>
        </div>
      </form>
    </WorkspaceDialog>}
  </>;
}

function CompletionControl({ record, done, busy, commit, open, onOpenChange, error }: {
  record: RecordItem; done: boolean; busy: boolean; commit: (resolution?: string) => void;
  open: boolean; onOpenChange: (open: boolean) => void; error: string;
}) {
  const id = useId();
  const action = record.kind === "issue" ? "해결" : "달성";
  const title = record.title || "제목 없는 기록";
  const close = () => onOpenChange(false);
  return <>
    <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={busy} aria-haspopup={done ? undefined : "dialog"}
      aria-label={title + " " + (done ? "다시 열기" : action)}
      onClick={() => done ? commit() : onOpenChange(true)}>
      {done ? "다시 열기" : action + "하기"}
    </Button>
    {open && <WorkspaceDialog title={kinds[record.kind] + " " + action} close={close} busy={busy}>
      <form className="grid min-w-0 gap-4" onSubmit={event => {
        event.preventDefault();
        if (!busy) commit(String(new FormData(event.currentTarget).get("resolution") ?? "").trim() || undefined);
      }}>
        <p className="text-st10 font-semibold [overflow-wrap:anywhere]">{title}</p>
        <Field className="min-w-0 gap-2">
          <FieldLabel htmlFor={id}>{action} 내용 (선택)</FieldLabel>
          <Textarea id={id} name="resolution" data-initial-focus rows={4} maxLength={4000} disabled={busy} />
        </Field>
        {error && <Alert variant="destructive">{error}</Alert>}
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={close}>취소</Button>
          <Button type="submit" aria-busy={busy} disabled={busy}>{action} 확인</Button>
        </div>
      </form>
    </WorkspaceDialog>}
  </>;
}
