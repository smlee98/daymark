import { useId } from "react";

import { DatePicker } from "@/components/shared/date-picker";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Member, MilestoneOption } from "@/features/scm/api/issue-api";

export default function IssueFields({ busy, members, msList, title, setTitle, desc, setDesc, labels, setLabels,
  assignees, setAssignees, milestone, setMilestone, due, setDue }: {
  busy: boolean;
  members: Member[];
  msList: MilestoneOption[];
  title: string; setTitle: (value: string) => void;
  desc: string; setDesc: (value: string) => void;
  labels: string; setLabels: (value: string) => void;
  assignees: number[]; setAssignees: (value: number[]) => void;
  milestone: string; setMilestone: (value: string) => void;
  due: string; setDue: (value: string) => void;
}) {
  const dueId = useId();
  return <fieldset disabled={busy} className="grid min-w-0 gap-3 border-0 p-0">
    <label className="grid gap-1 text-st11">제목
      <Input data-initial-focus placeholder="제목" value={title} onChange={e => setTitle(e.target.value)} required />
    </label>
    <label className="grid gap-1 text-st11">본문 (선택)
      <Textarea placeholder="본문(선택)" value={desc} onChange={e => setDesc(e.target.value)} rows={4} />
    </label>
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      <label className="grid gap-1 text-st11">라벨 (쉼표로 구분)
        <Input value={labels} onChange={e => setLabels(e.target.value)} />
      </label>
      <label className="grid gap-1 text-st11">마일스톤
        <FieldSelect value={milestone} className="w-full min-w-0" onValueChange={nextValue => setMilestone(nextValue)}>
          <Choice value="">마일스톤 없음</Choice>
          {milestone && !msList.some(m => String(m.id) === milestone) && <Choice value={milestone}>현재 마일스톤</Choice>}
          {msList.map(m => <Choice key={m.id} value={m.id}>{m.title}</Choice>)}
        </FieldSelect>
      </label>
      <div className="grid min-w-0 gap-1">
        <Label className="text-st11" htmlFor={dueId}>마감일</Label>
        <DatePicker id={dueId} label="마감일" value={due} disabled={busy} onChange={setDue} />
      </div>
      <label className="grid gap-1 text-st11">담당자
        <FieldSelect value={assignees[0] ?? ""} onValueChange={nextValue => setAssignees(nextValue ? [Number(nextValue)] : [])}
          className="w-full min-w-0">
          <Choice value="">담당자 없음</Choice>
          {assignees.length > 0 && !members.some(m => m.id === assignees[0]) && <Choice value={assignees[0]}>현재 담당자</Choice>}
          {members.map(m => <Choice key={m.id} value={m.id}>{m.name && m.name !== m.username ? m.name + " " : ""}@{m.username}</Choice>)}
        </FieldSelect>
      </label>
    </div>
  </fieldset>;
}
