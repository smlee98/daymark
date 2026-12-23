import { useId } from "react";

import { Choice, FieldSelect } from "@/components/shared/field-select";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { useSpaceList } from "@/hooks/use-space-list";

export function ProjectField({ base, userId, value, setValue, disabled, requiredChange = false }: {
  base: string; userId: string; value: string; setValue: (id: string) => void; disabled: boolean; requiredChange?: boolean;
}) {
  const id = useId();
  const projects = useSpaceList<{ id: string; name: string; user_ids: string[] }>(base + "/projects");
  const choices = projects.data?.filter(project => project.user_ids.includes(userId)) ?? [];
  if (!requiredChange && !value && projects.isSuccess && !choices.length) return null;
  return <Field className="min-w-0 gap-2">
    <FieldLabel htmlFor={id}>프로젝트 분류</FieldLabel>
    {projects.isPending ? <FieldDescription role="status">프로젝트를 불러오고 있어요.</FieldDescription> :
      projects.isError ? <div className="flex flex-wrap items-center gap-2">
        <FieldDescription>프로젝트를 불러오지 못했어요.</FieldDescription>
        <Button type="button" variant="outline" size="sm" disabled={disabled}
          onClick={() => void projects.refetch()}>프로젝트 다시 불러오기</Button>
      </div> :
      <FieldSelect id={id} value={value} onValueChange={setValue} disabled={disabled}>
        <Choice value="">프로젝트 미지정</Choice>
        {value && !choices.some(project => project.id === value) &&
          <Choice value={value} disabled>현재 분류 유지</Choice>}
        {choices.map(project => <Choice key={project.id} value={project.id}>{project.name}</Choice>)}
      </FieldSelect>}
    <FieldDescription>프로젝트를 바꿔도 이 업무의 공개 범위는 바뀌지 않아요.</FieldDescription>
  </Field>;
}
