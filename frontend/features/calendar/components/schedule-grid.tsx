import { createContext, useContext, useRef, type ComponentProps } from "react";
import { Day, Week } from "react-day-picker";
import { ko } from "react-day-picker/locale";
import { CalendarDays, ChevronRight, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Calendar, CalendarDayButton } from "@/components/ui/calendar";
import { Item, ItemContent, ItemGroup } from "@/components/ui/item";
import { EmptyList } from "@/components/shared/list-state";
import { dateKey, dayLabel, firstDay, lastDay, localDate, monday, shift, todayISO, type ScheduleMode } from "@/features/calendar/lib/schedule-date";
import { layoutWeek, type ScheduleEntry } from "@/features/calendar/lib/schedule-layout";

type ScheduleProps = {
  day: string;
  mode: ScheduleMode;
  entries: ScheduleEntry[];
  select: (iso: string) => void;
  openDay: (iso: string) => void;
  create?: { label: string; run: (iso: string) => void };
};

type GridContext = ScheduleProps & { moveFocus: (iso: string) => void };
const Grid = createContext<GridContext | null>(null);
const WeekLayout = createContext<ReturnType<typeof layoutWeek>>({});
const toneLabels = { task: "할 일", active: "진행 중", done: "완료", journal: "업무일지", issue: "이슈", goal: "목표" };
const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function ScheduleWeek(props: ComponentProps<typeof Week>) {
  const grid = useContext(Grid)!;
  const start = dateKey(props.week.days[0].date);
  const weekly = grid.mode === "week";
  if (weekly && start !== monday(grid.day)) return <></>;
  const layout = layoutWeek(start, grid.entries, weekly ? 5 : 2);
  return <WeekLayout.Provider value={layout}><Week {...props} /></WeekLayout.Provider>;
}

// Date and event buttons are siblings, not nested interactive elements. The bar
// spans columns visually, but belongs to its first visible day in the tab order.
function ScheduleCell(props: ComponentProps<typeof Day>) {
  const { openDay, create } = useContext(Grid)!;
  const iso = dateKey(props.day.date);
  const info = useContext(WeekLayout)[iso];
  if (!info || props.modifiers.hidden) return <Day {...props} />;
  return <Day {...props}>
    {props.children}
    {create && <Button type="button" variant="ghost" size="icon" className="wm-add"
      aria-label={iso + " " + create.label} aria-haspopup="dialog" tabIndex={props.modifiers.selected ? 0 : -1}
      onClick={() => create.run(iso)}><Plus aria-hidden /></Button>}
    {info.bars.map(({ entry, lane, span, continuesBefore, continuesAfter }) =>
      <Button key={entry.tone + entry.id} type="button" variant="ghost" size="sm"
        className="wm-event h-auto" data-tone={entry.tone}
        data-before={continuesBefore || undefined} data-after={continuesAfter || undefined}
        style={{ top: 34 + lane * 25, width: "calc(" + span * 100 + "% - 8px)" }}
        aria-label={iso + " " + toneLabels[entry.tone] + ": " + entry.title} title={entry.title}
        onClick={() => openDay(iso)}>
        <span className="truncate">{entry.title}</span>
      </Button>)}
    {info.hidden > 0 && <Button type="button" variant="ghost" size="sm" className="wm-more h-auto"
      aria-label={iso + " 일정 " + info.hidden + "건 더 보기"} onClick={() => openDay(iso)}>+{info.hidden}건</Button>}
    {info.count > 0 && <Button type="button" variant="ghost" size="sm" className="wm-count h-auto"
      aria-label={iso + " 일정 전체 보기"} onClick={() => openDay(iso)}>{info.count}건</Button>}
  </Day>;
}

function ScheduleDate({ day, modifiers, onKeyDown, ...props }: ComponentProps<typeof CalendarDayButton>) {
  const iso = dateKey(day.date);
  const { moveFocus, openDay } = useContext(Grid)!;
  const count = useContext(WeekLayout)[iso]?.count ?? 0;
  return <CalendarDayButton {...props} day={day} modifiers={modifiers} locale={ko}
    aria-label={iso + " · " + count + "건"} aria-pressed={!!modifiers.selected}
    aria-current={modifiers.today ? "date" : undefined} data-schedule-date={iso}
    className="wm-date aspect-auto min-w-0 rounded-none p-0"
    onDoubleClick={() => openDay(iso)}
    onKeyDown={event => {
      const step = offsets[event.key];
      if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        onKeyDown?.(event);
        return;
      }
      event.preventDefault();
      moveFocus(shift(iso, step));
    }}>
    <span>{day.date.getDate()}</span>
  </CalendarDayButton>;
}

const components = { Day: ScheduleCell, DayButton: ScheduleDate, Week: ScheduleWeek };

function Agenda({ day, entries, openDay }: ScheduleProps) {
  const month = day.slice(0, 7);
  const groups = new Map<string, ScheduleEntry[]>();
  for (const entry of entries) {
    if (entry.start.slice(0, 7) > month || entry.end.slice(0, 7) < month) continue;
    const key = entry.start < month + "-01" ? month + "-01" : entry.start;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(entry);
  }
  if (!groups.size) return <EmptyList icon={CalendarDays} message="이달에는 표시할 일정이 없어요." />;
  return <ItemGroup aria-label="기간별 일정" className="wm-item-rows min-w-0 gap-0 border-y border-line">
    {Array.from(groups.keys()).sort().map(iso => (
      <Item key={iso} role="listitem" className="grid min-w-0 items-start gap-1 px-0 py-3 @xl:grid-cols-[10rem_minmax(0,1fr)]">
        <time dateTime={iso} className="py-2 text-st11 font-semibold tabular-nums">{dayLabel(iso)}</time>
        <ItemContent className="min-w-0 gap-0">
          {groups.get(iso)!.map(entry => <Button type="button" key={entry.tone + entry.id}
            variant="ghost" onClick={() => openDay(iso)}
            className="h-auto min-h-11 w-full min-w-0 justify-start gap-2 whitespace-normal px-1.5 py-2 text-left">
            <span data-tone={entry.tone} className="wm-event-label shrink-0 text-t7">{toneLabels[entry.tone]}</span>
            <span className="min-w-0 flex-1 text-t6 [overflow-wrap:anywhere]">
              <span className={entry.tone === "done" ? "text-muted-foreground line-through" : ""}>{entry.title}</span>
              {entry.start !== entry.end && <span className="block text-t7 text-muted-foreground tabular-nums">
                {entry.start} – {entry.end}
              </span>}
            </span>
            <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
          </Button>)}
        </ItemContent>
      </Item>
    ))}
  </ItemGroup>;
}

export function ScheduleGrid(props: ScheduleProps) {
  const root = useRef<HTMLDivElement>(null);
  const { mode, day, select } = props;
  if (mode === "day") return null;
  if (mode === "agenda") return <Agenda {...props} />;
  const date = localDate(day);
  function moveFocus(iso: string) {
    select(iso);
    requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('[data-schedule-date="' + iso + '"]')?.focus());
  }
  return <div ref={root} className="wm-schedule min-w-0" data-mode={mode}>
    <Grid.Provider value={{ ...props, moveFocus }}>
      <Calendar mode="single" required month={date} selected={date} today={localDate(todayISO())}
        locale={ko} weekStartsOn={1} showOutsideDays hideNavigation
        startMonth={localDate(firstDay)} endMonth={localDate(lastDay)}
        onMonthChange={next => select(dateKey(next))}
        onSelect={next => select(dateKey(next))}
        components={components}
        className="w-full min-w-0 bg-transparent p-0"
        classNames={{
          root: "w-full min-w-0", months: "w-full min-w-0", month: "w-full min-w-0",
          month_caption: "sr-only", month_grid: "w-full table-fixed border-collapse",
          weekdays: "grid grid-cols-7", weekday: "py-2 text-center text-t7 font-medium text-muted-foreground",
          week: "grid w-full grid-cols-7", day: "wm-day relative min-w-0 p-0", today: "", outside: "",
        }} />
    </Grid.Provider>
  </div>;
}
