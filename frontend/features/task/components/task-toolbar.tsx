import { TaskCompletion } from "@/features/task/components/task-completion";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useId } from "react";
import { RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { views, statuses, priorityOptions, initial, type Filters, type View, type useTaskViews } from "@/features/task/hooks/use-task-views";

export function TaskToolbar({ control, count, total, completed, calendarOnly = false, hideHeading = false }: {
  control: ReturnType<typeof useTaskViews>; count: number; total: number; completed: number; calendarOnly?: boolean; hideHeading?: boolean;
}) {
  const id = useId();
  const { view, choose, settings, change, search, setSearch } = control;
  const selected = Number(settings.priority !== "all") + Number(settings.status !== "all");
  const filtered = count !== total || selected > 0 || !!search.trim();
  const progress = <span role="status" className="flex items-center gap-2 text-st11 tabular-nums text-body">
    {filtered ? total + "건 중 " + count + "건" : count ? <>
      <TaskCompletion compact completed={completed} total={count} />
      {completed}/{count} 완료
    </> : "0건"}
  </span>;
  return <>
    {!calendarOnly && <header className="flex min-w-0 flex-col gap-2 @4xl:flex-row @4xl:items-center @4xl:justify-between">
      <div className="flex items-center gap-3">
        <h2 id="task-heading" className={hideHeading ? "sr-only" : "text-t4 font-semibold"}>할 일</h2>
        {progress}
      </div>
      <ToggleGroup type="single" aria-label="할 일 보기" spacing={1} value={view}
        onValueChange={next => { if (next && Object.hasOwn(views, next)) choose(next as View); }}
        className="grid w-full min-w-0 grid-cols-3 rounded-none border-b border-line pb-2 @[23rem]:grid-cols-6 @4xl:w-auto @4xl:border-0 @4xl:pb-0">
        {(Object.keys(views) as View[]).map(key => {
          const [label, Icon] = views[key];
          return <ToggleGroupItem key={key} value={key}
            className="min-h-10 min-w-0 px-1 text-t7 data-[state=on]:bg-accent data-[state=on]:text-accent-foreground @lg:px-2 @lg:text-st11">
            <Icon className="hidden size-4 @xl:block" aria-hidden />{label}
          </ToggleGroupItem>;
        })}
      </ToggleGroup>
    </header>}
    <Collapsible role="group" aria-label="할 일 검색과 필터" className="flex min-w-0 flex-wrap items-center gap-2">
      {calendarOnly && <div className="sr-only @5xl:not-sr-only @5xl:mr-2">{progress}</div>}
      <FieldLabel className="sr-only" htmlFor={id + "-q"}>할 일 검색</FieldLabel>
      <InputGroup className="h-10 min-w-0 flex-1 @3xl:max-w-sm">
        <InputGroupInput type="search" id={id + "-q"} placeholder="할 일 검색"
          value={search} onChange={event => setSearch(event.target.value)} />
        <InputGroupAddon><Search aria-hidden /></InputGroupAddon>
      </InputGroup>
      <CollapsibleTrigger asChild>
        <Button type="button" variant={selected ? "secondary" : "outline"} aria-label="필터"
          aria-describedby={selected ? id + "-active" : undefined} className="h-10 gap-1 px-2 @3xl:hidden">
          <SlidersHorizontal aria-hidden />필터{selected > 0 && <span id={id + "-active"}>{selected}<span className="sr-only">개 적용 중</span></span>}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent forceMount
        className="hidden min-w-0 basis-full data-[state=open]:block @3xl:ml-auto @3xl:block @3xl:basis-auto">
        <FieldGroup className="grid min-w-0 grid-cols-2 items-end gap-2 border-t border-line pt-2 [container-type:normal] @3xl:flex @3xl:flex-row @3xl:items-center @3xl:border-0 @3xl:pt-0">
          <Field className="min-w-0 gap-1 @3xl:w-32">
            <FieldLabel htmlFor={id + "-state"} className="@3xl:sr-only">상태<span className="sr-only"> 필터</span></FieldLabel>
            <FieldSelect id={id + "-state"} value={settings.status}
              onValueChange={nextValue => change({ status: nextValue as Filters["status"] })}>
              {Object.entries(statuses).map(([key, label]) => <Choice key={key} value={key}>{label}</Choice>)}
            </FieldSelect>
          </Field>
          <Field className="min-w-0 gap-1 @3xl:w-36">
            <FieldLabel htmlFor={id + "-priority"} className="@3xl:sr-only">우선순위<span className="sr-only"> 필터</span></FieldLabel>
            <FieldSelect id={id + "-priority"} value={settings.priority}
              onValueChange={nextValue => change({ priority: nextValue as Filters["priority"] })}>
              {Object.entries(priorityOptions).map(([key, label]) => <Choice key={key} value={key}>{label}</Choice>)}
            </FieldSelect>
          </Field>
          <Button type="button" variant="ghost" className="col-span-2 h-10 gap-2 justify-self-end text-body"
            disabled={!filtered && !settings.sort} onClick={() => { setSearch(""); change(initial); }}>
            <RotateCcw aria-hidden />조건 초기화
          </Button>
        </FieldGroup>
      </CollapsibleContent>
    </Collapsible>
  </>;
}
