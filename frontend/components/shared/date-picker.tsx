"use client";

import { useState, type AriaAttributes } from "react";
import { format, isValid, parseISO } from "date-fns";
import { CalendarDays } from "lucide-react";
import { ko } from "react-day-picker/locale";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type DatePickerProps = Pick<AriaAttributes, "aria-invalid" | "aria-describedby"> & {
  id: string;
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
};

// Date-only values represent local days, not UTC timestamps.
function localDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return;
  const day = parseISO(value);
  return isValid(day) ? day : undefined;
}

export function DatePicker({ id, label, value, disabled, onChange, ...aria }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const selected = localDay(value);

  function commit(day?: Date) {
    onChange(day ? format(day, "yyyy-MM-dd") : "");
    setOpen(false);
  }

  function apply() {
    const day = localDay(draft.trim());
    if (day) commit(day);
    else setInvalid(true);
  }

  return <Popover modal open={open && !disabled} onOpenChange={next => {
    setOpen(next);
    if (next) {
      setDraft(value);
      setInvalid(false);
    }
  }}>
    <PopoverTrigger asChild>
      <Button type="button" variant="outline" id={id} value={value} disabled={disabled} {...aria}
        className="h-auto min-h-[42px] w-full min-w-0 justify-between rounded-[10px] px-3 tabular-nums">
        <span className={selected ? "truncate" : "truncate text-muted-foreground"}>
          {selected ? format(selected, "yyyy.MM.dd") : "날짜 선택"}
        </span>
        <CalendarDays aria-hidden className="size-4 text-muted-foreground" />
      </Button>
    </PopoverTrigger>
    <PopoverContent aria-label={label + " 달력"} collisionPadding={10}
      onOpenAutoFocus={event => {
        const content = event.currentTarget as HTMLElement;
        const day = content.querySelector<HTMLButtonElement>('button[data-day][tabindex="0"]');
        if (day) {
          event.preventDefault();
          day.focus();
        }
      }}
      className="max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-20px)] gap-2 overflow-y-auto rounded-xl p-3">
      <Calendar mode="single" required locale={ko} weekStartsOn={1}
        defaultMonth={selected} selected={selected} onSelect={commit}
        startMonth={parseISO("0001-01-01")} endMonth={parseISO("9999-12-01")}
        className="w-full p-0 [--cell-size:2.25rem]"
        classNames={{
          month_grid: "w-full table-fixed border-collapse",
          weekdays: "grid grid-cols-7 border-b pb-2",
          week: "mt-1 grid w-full grid-cols-7",
        }} />
      <div className="flex items-center gap-2 border-t pt-3">
        <Input aria-label="날짜 직접 입력" placeholder="YYYY-MM-DD" value={draft}
          aria-invalid={invalid} maxLength={10} autoComplete="off"
          onChange={event => { setDraft(event.target.value); setInvalid(false); }}
          onKeyDown={event => {
            if (event.key === "Enter") {
              event.preventDefault();
              apply();
            }
          }} />
        <Button type="button" variant="outline" onClick={apply}>적용</Button>
      </div>
      {invalid && <p role="alert" className="text-sm text-destructive">올바른 날짜를 입력해 주세요. 예: 2026-03-15</p>}
      <div className="flex justify-between">
        <Button type="button" variant="ghost" size="sm" disabled={!value} onClick={() => commit()}>지우기</Button>
        <Button type="button" variant="ghost" size="sm" className="text-primary" onClick={() => commit(new Date())}>오늘</Button>
      </div>
    </PopoverContent>
  </Popover>;
}
