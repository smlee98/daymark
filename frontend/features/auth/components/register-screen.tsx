"use client";

import { FieldGroup } from "@/components/ui/field";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import {
  AccountLink, AuthField, AuthNotice, AuthScreen, AuthSubmit, PolicyNotice, SecretField, SetupRequired, AUTHENTICATED_HOME, focusField, loginIdError,
  loginIdHint, passwordError, passwordHint, useAuthOptions, useAuthRequest, type SessionResult,
} from "@/features/auth/components/auth-screen";
import { Alert } from "@/components/ui/alert";
import { api, saveJwt } from "@/lib/api";

export default function RegisterScreen() {
  const router = useRouter();
  const { options, failed, retry } = useAuthOptions();
  const { busy, error, clearError, submit } = useAuthRequest();
  const [fields, setFields] = useState<{ name?: string; loginId?: string; password?: string }>({});
  const inviteOnly = options?.registration === "invite";

  if (options?.setup_required) {
    return <AuthScreen title="최초 설정이 필요해요"><SetupRequired /></AuthScreen>;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = String(values.get("name") ?? "").trim();
    const loginId = String(values.get("username") ?? "").trim();
    const password = String(values.get("new-password") ?? "");
    const inviteCode = String(values.get("invite-code") ?? "").trim();
    const result = { name: name ? "" : "사용할 이름을 입력해 주세요.", loginId: loginIdError(loginId), password: passwordError(password) };
    setFields(result);
    if (result.name || result.loginId || result.password) {
      focusField(form, result.name ? "name" : result.loginId ? "username" : "new-password");
      return;
    }

    void submit(async () => {
      const session = await api<SessionResult>("/auth/signup", {
        method: "POST",
        body: JSON.stringify({ name, login_id: loginId, password, ...(inviteOnly ? { invite_code: inviteCode } : {}) }),
      });
      saveJwt(session.access_token);
      router.replace(AUTHENTICATED_HOME);
    }, "가입하지 못했어요. 연결을 확인하고 다시 시도해 주세요.");
  }

  return (
    <AuthScreen title="회원가입"
      description={inviteOnly ? "관리자에게 받은 초대 코드가 필요해요." : undefined}
      footer={<AccountLink href="/login">로그인으로 돌아가기</AccountLink>}>
      {failed ? <PolicyNotice retry={retry} />
        : !options ? <AuthNotice status="가입 설정을 확인하는 중이에요." />
        : options.registration === "closed" ? <Alert role="status">지금은 가입할 수 없어요. 관리자에게 문의해 주세요.</Alert>
        : <form onSubmit={handleSubmit} aria-busy={busy}>
          <FieldGroup className="gap-4">
            {inviteOnly && <AuthField id="invite-code" label="초대 코드" required maxLength={128}
              autoCapitalize="none" spellCheck={false} onInput={clearError} />}
            <AuthField id="name" label="이름" autoComplete="name" required maxLength={100} error={fields.name}
              onInput={() => { setFields((prev) => ({ ...prev, name: "" })); clearError(); }} />
            <AuthField id="username" label="아이디" hint={loginIdHint} autoComplete="username" autoCapitalize="none"
              spellCheck={false} required maxLength={40} error={fields.loginId}
              onInput={() => { setFields((prev) => ({ ...prev, loginId: "" })); clearError(); }} />
            <SecretField id="new-password" label="비밀번호" hint={passwordHint} autoComplete="new-password"
              required maxLength={256} error={fields.password}
              onInput={() => { setFields((prev) => ({ ...prev, password: "" })); clearError(); }} />
            <AuthNotice error={error} />
            <AuthSubmit busy={busy}>계정 만들기</AuthSubmit>
          </FieldGroup>
        </form>}
    </AuthScreen>
  );
}
