import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { ViewFilter } from "@/components/shared/view-filter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { dayLabel, firstDay, lastDay, monday, shift, todayISO, type ScheduleMode } from "@/features/calendar/lib/schedule-date";

function MonthPicker({ month, select }: { month: string; select: (day: string) => void }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(month.slice(0, 4));
  const validYear = /^\d{4}$/.test(year) && year !== "0000";
  const label = month.slice(0, 4) + "년 " + Number(month.slice(5)) + "월";
  function stepYear(step: number) {
    setYear(String(Number(year) + step).padStart(4, "0"));
  }

  return <Popover modal open={open} onOpenChange={next => {
    if (next) setYear(month.slice(0, 4));
    setOpen(next);
  }}>
    <PopoverTrigger asChild>
      <Button type="button" variant="ghost" value={month} aria-label={"표시할 월: " + label}
        className="h-auto min-h-10 gap-2 px-1.5 text-t5 font-semibold tabular-nums">
        {label}<ChevronDown className="size-4 text-muted-foreground" aria-hidden />
      </Button>
    </PopoverTrigger>
    <PopoverContent aria-label="연도와 월 선택" align="start" collisionPadding={12}
      className="max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw-24px)] gap-3 overflow-y-auto rounded-xl p-3"
      onOpenAutoFocus={event => {
        const active = (event.currentTarget as HTMLElement).querySelector<HTMLButtonElement>('[aria-pressed="true"]');
        if (active) {
          event.preventDefault();
          active.focus();
        }
      }}>
      <div className="flex items-center justify-between gap-2 border-b pb-3">
        <Button type="button" size="icon" variant="ghost" aria-label="이전 연도"
          disabled={!validYear || year === "0001"} onClick={() => stepYear(-1)}><ChevronLeft aria-hidden /></Button>
        <Input aria-label="연도" inputMode="numeric" autoComplete="off" maxLength={4} value={year}
          className="w-24 text-center font-semibold tabular-nums" aria-invalid={!validYear}
          onFocus={event => event.target.select()}
          onChange={event => setYear(event.target.value.replace(/\D/g, ""))} />
        <Button type="button" size="icon" variant="ghost" aria-label="다음 연도"
          disabled={!validYear || year === "9999"} onClick={() => stepYear(1)}><ChevronRight aria-hidden /></Button>
      </div>
      {!validYear && <p role="alert" className="text-t7 text-destructive">연도를 0001~9999 사이로 입력해 주세요.</p>}
      <div className="grid grid-cols-3 gap-1">
        {Array.from({ length: 12 }, (_, index) => {
          const value = year + "-" + String(index + 1).padStart(2, "0");
          const active = month === value;
          return <Button type="button" key={index} variant={active ? "default" : "ghost"}
            disabled={!validYear} aria-pressed={active} className="min-h-10 tabular-nums"
            onClick={() => { select(value + "-01"); setOpen(false); }}>{index + 1}월</Button>;
        })}
      </div>
    </PopoverContent>
  </Popover>;
}

function RangeLabel({ day, mode }: { day: string; mode: ScheduleMode }) {
  const start = monday(day);
  const end = shift(start, 6);
  const from = start.slice(0, 4) + "년 " + dayLabel(start).split(" (")[0];
  const until = (start.slice(0, 4) !== end.slice(0, 4) ? end.slice(0, 4) + "년 " : "") + dayLabel(end).split(" (")[0];
  return <h2 className="text-t5 font-semibold tabular-nums" aria-live="polite">
    {mode === "week" ? from + " – " + until : day.slice(0, 4) + "년 " + dayLabel(day)}
  </h2>;
}

export function ScheduleToolbar({ day, select, mode = "month", onMode, children }: {
  day: string; select: (day: string) => void; mode?: ScheduleMode;
  onMode?: (mode: ScheduleMode) => void; children?: ReactNode;
}) {
  const toolbar = useRef<HTMLDivElement>(null);
  const previous = useRef(mode);
  useEffect(() => {
    // Opening a day removes the event button. Keep the next keyboard action in this calendar.
    if (previous.current !== mode && mode === "day" && document.activeElement === document.body) {
      toolbar.current?.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]')?.focus();
    }
    previous.current = mode;
  }, [mode]);
  const monthly = mode === "month" || mode === "agenda";
  const step = (n: number) => monthly ? shift(day, 0, n) : shift(day, mode === "week" ? n * 7 : n);
  return <div ref={toolbar} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
    <div className="flex min-w-0 basis-full flex-wrap items-center justify-between gap-x-3 gap-y-1 @2xl:basis-auto @xl:justify-start">
      {monthly ? <MonthPicker month={day.slice(0, 7)} select={select} /> : <RangeLabel day={day} mode={mode} />}
      <div role="group" aria-label="캘린더 기간" className="inline-flex shrink-0 items-center gap-0.5">
        <Button type="button" aria-label={monthly ? "이전 달" : "이전 기간"} variant="ghost" size="icon"
          disabled={monthly ? day.startsWith("0001-01") : day === firstDay} onClick={() => select(step(-1))}>
          <ChevronLeft aria-hidden />
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => select(todayISO())}>오늘</Button>
        <Button type="button" aria-label={monthly ? "다음 달" : "다음 기간"} variant="ghost" size="icon"
          disabled={monthly ? day.startsWith("9999-12") : day === lastDay} onClick={() => select(step(1))}>
          <ChevronRight aria-hidden />
        </Button>
      </div>
    </div>
    {children}
    {onMode && <ViewFilter<ScheduleMode> label="보기 단위" value={mode} onValueChange={onMode}
      className="grid w-full shrink-0 grid-cols-4 sm:w-full @2xl:flex @2xl:w-fit"
      choices={[["month", "월"], ["week", "주"], ["day", "일"], ["agenda", "목록"]]} />}
  </div>;
}
