import { Choice, FieldSelect } from "@/components/shared/field-select";
import { Circle, CircleCheck, CircleDot } from "lucide-react";
import { useId } from "react";
import { DatePicker } from "@/components/shared/date-picker";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";

import { invalidRange, priorities, taskStatuses, type TaskProperties } from "@/features/task/lib/task";

export function TaskFields({ value, onChange, disabled }: {
  value: TaskProperties; onChange: (value: TaskProperties) => void; disabled: boolean;
}) {
  const id = useId();
  const invalid = invalidRange(value);
  return <FieldGroup className="grid min-w-0 gap-3 [grid-template-columns:repeat(2,minmax(0,1fr))]">
    <Field className="min-w-0 gap-2">
      <FieldLabel htmlFor={id + "-status"}>할 일 상태</FieldLabel>
      <FieldSelect data-initial-focus id={id + "-status"} disabled={disabled} value={value.status}
        onValueChange={nextValue => onChange({ ...value, status: nextValue as TaskProperties["status"] })}>
        {Object.entries(taskStatuses).map(([key, label]) => <Choice key={key} value={key}>{label}</Choice>)}
      </FieldSelect>
    </Field>
    <Field className="min-w-0 gap-2">
      <FieldLabel htmlFor={id + "-priority"}>우선순위</FieldLabel>
      <FieldSelect id={id + "-priority"} disabled={disabled} value={value.priority}
        onValueChange={nextValue => onChange({ ...value, priority: nextValue as TaskProperties["priority"] })}>
        {Object.entries(priorities).map(([key, label]) => <Choice key={key} value={key}>{label}</Choice>)}
      </FieldSelect>
    </Field>
    {(["start_date", "due_date"] as const).map(field => <Field key={field} className="min-w-0 gap-2" data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={id + field}>{field === "start_date" ? "시작일" : "마감일"}</FieldLabel>
      <DatePicker id={id + field} label={field === "start_date" ? "시작일" : "마감일"} disabled={disabled}
        aria-invalid={invalid} aria-describedby={invalid ? id + "-range" : undefined}
        value={value[field] ?? ""} onChange={date => onChange({ ...value, [field]: date || null })} />
    </Field>)}
    {invalid && <FieldError className="col-span-full" id={id + "-range"}>마감일은 시작일과 같거나 그 이후로 선택해 주세요.</FieldError>}
  </FieldGroup>;
}

const stateIcons = { open: Circle, in_progress: CircleDot, done: CircleCheck };

export function TaskState({ status, children }: { status: TaskProperties["status"]; children?: React.ReactNode }) {
  const Icon = stateIcons[status];
  return <span className={"inline-flex shrink-0 items-center gap-2 whitespace-nowrap " +
    (status === "in_progress" ? "text-accent-foreground" : "text-body")}>
    <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
    {children ?? taskStatuses[status]}
  </span>;
}
