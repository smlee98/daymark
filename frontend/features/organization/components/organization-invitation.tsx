import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { api } from "@/lib/api";
import { organizationDateFormat } from "@/features/organization/types";
import { EntryForm } from "@/features/organization/components/management-forms";

type Invite = { code: string; expires_at: string };

export function OrganizationInvitation({ route }: { route: string }) {
  const [invite, setInvite] = useState<Invite>();
  const client = useQueryClient();
  return (
    <EntryForm dialogTitle="구성원 초대" onClose={() => setInvite(undefined)}
      id="invite-login-id" label="초대할 계정의 아이디" button="초대 코드 발급" maxLength={40}
      success="초대 코드를 만들었어요." submit={async (login_id) => {
        setInvite(await api<Invite>(route + "/invitations", { method: "POST", body: JSON.stringify({ login_id }) }));
        await client.invalidateQueries({ queryKey: [route + "/audit"], exact: true });
      }}>{close => <>
        <p className="text-st11 text-body">재초대해도 이전 팀·프로젝트·공유 접근 권한은 복구되지 않아요.</p>
        {invite && <FieldGroup className="gap-3 border-t border-line pt-3">
          <Field>
            <FieldLabel htmlFor="issued-workspace-code">발급된 초대 코드</FieldLabel>
            <Input id="issued-workspace-code" readOnly value={invite.code} aria-describedby="workspace-code-expiration"
              onFocus={event => event.currentTarget.select()} />
            <FieldDescription id="workspace-code-expiration">
              이 코드는 요청한 계정에만 전달하세요. 만료: <time dateTime={invite.expires_at}>
                {organizationDateFormat.format(new Date(invite.expires_at))}
              </time>
            </FieldDescription>
          </Field>
          <Button type="button" variant="outline" className="self-end" onClick={close}>코드 숨기기</Button>
        </FieldGroup>}
      </>}</EntryForm>
  );
}
