import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useId } from "react";
import { scopes, type Scope, type useWorkspaceVisibility } from "@/features/workspace/hooks/use-workspace-visibility";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Button } from "@/components/ui/button";

export function WorkspaceVisibility({ control, busy }: {
  control: ReturnType<typeof useWorkspaceVisibility>; busy: boolean;
}) {
  const id = useId();
  const { scope, target, selectScope, setTarget, lookup, choices, options, personal } = control;
  if (personal) return null;
  return (
    <FieldGroup className={lookup ? "grid min-w-0 gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,8.5rem),1fr))]" : "min-w-0"}>
      <Field className="min-w-0 gap-2">
        <FieldLabel htmlFor={id + "-scope"}>공개 범위</FieldLabel>
        <FieldSelect id={id + "-scope"} disabled={busy} value={scope}
          onValueChange={nextValue => selectScope(nextValue as Scope)}>
          {Object.entries(scopes).map(([key, text]) => <Choice key={key} value={key}>{text}</Choice>)}
        </FieldSelect>
      </Field>
      {lookup && <Field className="min-w-0 gap-2">
        <FieldLabel htmlFor={id + "-target"}>공개 대상</FieldLabel>
        <FieldSelect placeholder={choices.isPending ? "확인 중…" : choices.isError ? "대상을 불러오지 못했어요" :
            options.length ? "선택해 주세요" : "선택할 수 있는 대상이 없어요"} id={id + "-target"} required disabled={busy || choices.isError}
          value={target} onValueChange={nextValue => setTarget(nextValue)}>
          {options.filter(option => option.id ?? option.user_id).map((option) => (
            <Choice key={option.id ?? option.user_id} value={option.id ?? option.user_id!}>{option.name}</Choice>
          ))}
        </FieldSelect>
      </Field>}
      {lookup && choices.isError && <Button type="button" variant="outline" disabled={busy} className="col-span-full justify-self-start"
        onClick={() => void choices.refetch()}>공개 대상 다시 불러오기</Button>}
    </FieldGroup>
  );
}
