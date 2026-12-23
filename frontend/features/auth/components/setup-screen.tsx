"use client";

import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useState, type FormEvent } from "react";

import {
  AccountLink, AuthField, AuthNotice, AuthScreen, AuthSubmit, PolicyNotice, SecretField,
  focusField, loginIdError, loginIdHint, passwordError, passwordHint, useAuthOptions, useAuthRequest,
} from "@/features/auth/components/auth-screen";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { api } from "@/lib/api";

export default function SetupScreen() {
  const { options, failed, retry } = useAuthOptions();
  const { busy, error, clearError, submit } = useAuthRequest();
  const [complete, setComplete] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; username?: string; password?: string }>({});

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!options?.setup_required || options.setup_available === false) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = String(values.get("name") ?? "").trim();
    const loginId = String(values.get("username") ?? "").trim();
    const password = String(values.get("new-password") ?? "");
    const fields = { name: name ? "" : "관리자 이름을 입력해 주세요.", username: loginIdError(loginId), password: passwordError(password) };
    setErrors(fields);
    if (fields.name || fields.username || fields.password) {
      focusField(form, fields.name ? "name" : fields.username ? "username" : "new-password");
      return;
    }
    void submit(async () => {
      await api<{ ok: true }>("/auth/setup", {
        method: "POST",
        body: JSON.stringify({
          setup_token: String(values.get("setup-token") ?? "").trim(),
          name,
          login_id: loginId,
          password,
          registration: values.get("registration"),
        }),
        cache: "no-store",
      });
      form.reset();
      setComplete(true);
    }, "설정을 저장하지 못했어요. 연결을 확인하고 다시 시도해 주세요.");
  }

  if (complete || (options && !options.setup_required)) {
    return (
      <AuthScreen title={complete ? "초기 설정을 마쳤어요" : "이미 설정된 설치 환경이에요"}
        description={complete ? "방금 만든 관리자 아이디와 비밀번호로 로그인해 주세요." : "기존 계정으로 로그인해 주세요."}>
        <Button asChild size="lg" data-product-size="xl" className="w-full"><AccountLink href="/login">로그인으로 이동</AccountLink></Button>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title="최초 관리자 설정" description="이 설치의 관리자 계정과 신규 가입 방식을 정해요. 기존 계정에는 영향을 주지 않아요."
      footer={<AccountLink href="/login">로그인으로 돌아가기</AccountLink>}>
      {failed ? <PolicyNotice retry={retry} />
        : !options ? <AuthNotice status="초기 설정 상태를 확인하는 중이에요." />
        : options.setup_available === false ? <AuthNotice status="브라우저에서 초기 설정을 시작할 수 없어요. 설치 운영자가 서버 설정의 APP_SECRET과 SETUP_TOKEN을 확인한 뒤 다시 시도해 주세요." />
        : <form onSubmit={handleSubmit} aria-busy={busy}>
          <FieldGroup className="gap-4">
            <SecretField id="setup-token" label="설치 확인 키" hint="설치 설정의 SETUP_TOKEN 값이에요."
              autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={512} required onInput={clearError} />
            <AuthField id="name" label="관리자 이름" autoComplete="name" maxLength={100} required
              error={errors.name} onInput={() => { setErrors(previous => ({ ...previous, name: "" })); clearError(); }} />
            <AuthField id="username" label="관리자 아이디" hint={loginIdHint} error={errors.username} autoComplete="username"
              autoCapitalize="none" spellCheck={false} maxLength={40} required
              onInput={() => { setErrors((previous) => ({ ...previous, username: "" })); clearError(); }} />
            <SecretField id="new-password" label="관리자 비밀번호" hint={passwordHint} error={errors.password}
              autoComplete="new-password" maxLength={256} required
              onInput={() => { setErrors((previous) => ({ ...previous, password: "" })); clearError(); }} />
            <Field className="gap-2">
              <FieldLabel htmlFor="registration">가입 방식</FieldLabel>
              <FieldSelect id="registration" name="registration" defaultValue="invite"
                aria-describedby="registration-details" onValueChange={clearError}>
                <Choice value="invite">초대 전용</Choice>
                <Choice value="open">공개 가입</Choice>
                <Choice value="closed">신규 가입 중단</Choice>
              </FieldSelect>
              <FieldDescription id="registration-details">초대 전용이면 관리자가 발급한 초대 코드가 있어야 가입할 수 있어요.</FieldDescription>
            </Field>
            <AuthNotice error={error} />
            <AuthSubmit busy={busy}>설정 완료</AuthSubmit>
          </FieldGroup>
        </form>}
    </AuthScreen>
  );
}
