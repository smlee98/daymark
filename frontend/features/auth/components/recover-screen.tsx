"use client";

import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useId, useState, type FormEvent } from "react";

import {
  AccountLink, AuthField, AuthNotice, AuthScreen, AuthSubmit, PolicyNotice, SecretField,
  focusField, passwordError, passwordHint, useAuthOptions, useAuthRequest,
} from "@/features/auth/components/auth-screen";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { api } from "@/lib/api";

type LegacyAction = "reveal" | "rotate";
type LegacyResult = { token: string; display_name: string; rotated: boolean };

export default function RecoverScreen() {
  const { options, failed, retry } = useAuthOptions();
  // The PIN form stays hidden until the client receives the login policy.
  const [legacy, setLegacy] = useState(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("mode") === "pin"
  );
  const usePin = legacy && options?.legacy_login === true;
  const [action, setAction] = useState<LegacyAction>("reveal");
  const [legacyResult, setLegacyResult] = useState<LegacyResult | null>(null);
  const [reset, setReset] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const actionHelp = useId();
  const { busy, error, clearError, submit } = useAuthRequest();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    if (usePin) {
      const name = String(values.get("name") ?? "").trim();
      if (!name) {
        setFieldError("기존 계정의 이름을 입력해 주세요.");
        focusField(form, "name");
        return;
      }
      void submit(async () => {
        const result = await api<Omit<LegacyResult, "rotated">>("/auth/recover-token", {
          method: "POST",
          body: JSON.stringify({ name, pin: String(values.get("pin") ?? ""), action }),
        });
        setLegacyResult({ ...result, rotated: action === "rotate" });
      }, "기존 토큰을 복구하지 못했어요. 연결을 확인하고 다시 시도해 주세요.");
      return;
    }
    const newPassword = String(values.get("new-password") ?? "");
    const invalid = passwordError(newPassword);
    setFieldError(invalid);
    if (invalid) {
      focusField(form, "new-password");
      return;
    }

    void submit(async () => {
      await api("/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ code: String(values.get("reset-code") ?? "").trim(), new_password: newPassword }),
      });
      setReset(true);
    }, "비밀번호를 바꾸지 못했어요. 연결을 확인하고 다시 시도해 주세요.");
  }

  const footer = <AccountLink href="/login">로그인으로 돌아가기</AccountLink>;
  if (reset) {
    return (
      <AuthScreen title="비밀번호를 바꿨어요" footer={footer}>
        <Alert role="status">방금 만든 비밀번호로 로그인해 주세요.</Alert>
      </AuthScreen>
    );
  }
  if (legacyResult) {
    return (
      <AuthScreen title={legacyResult.rotated ? "새 토큰을 발급했어요" : "기존 토큰을 확인하세요"} footer={footer}>
        <div className="grid gap-4">
          <p className="text-st10 text-body"><strong>{legacyResult.display_name}</strong> 계정의 토큰이에요.</p>
          <AuthField id="legacy-token" label="8자리 토큰" value={legacyResult.token} readOnly spellCheck={false}
            onFocus={(event) => event.currentTarget.select()} />
          {legacyResult.rotated && <Alert role="status">이전 토큰은 사용할 수 없어요. 연동 도구에도 새 토큰을 등록해 주세요.</Alert>}
        </div>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title={usePin ? "기존 토큰 복구" : "비밀번호 재설정"}
      description={usePin ? "기존 계정의 이름과 PIN으로 토큰을 확인하세요." : "관리자에게 받은 일회용 재설정 코드가 필요해요."}
      footer={footer}>
      <div className="grid gap-4">
        {failed && <PolicyNotice retry={retry} />}
        <form key={usePin ? "pin" : "password"} onSubmit={handleSubmit} aria-busy={busy}>
          <FieldGroup className="gap-4">
            {usePin ? <>
              <AuthField id="name" label="이름" autoComplete="username" required maxLength={100}
                error={fieldError} onInput={() => { setFieldError(""); clearError(); }} />
              <SecretField id="pin" label="PIN" autoComplete="current-password" hint="숫자 6자리"
                inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required onInput={clearError} />
              <Field className="gap-2">
                <FieldLabel htmlFor="token-action">토큰 복구 방식</FieldLabel>
                <FieldSelect id="token-action" value={action}
                  disabled={busy} aria-describedby={actionHelp}
                  onValueChange={nextValue => setAction(nextValue === "rotate" ? "rotate" : "reveal")}>
                  <Choice value="reveal">기존 토큰 확인</Choice>
                  <Choice value="rotate">새 토큰 발급</Choice>
                </FieldSelect>
                <FieldDescription id={actionHelp}>
                  {action === "rotate" ? "새 토큰을 발급하면 이전 토큰은 사용할 수 없어요." : "기존 토큰을 확인해도 연동 설정은 바뀌지 않아요."}
                </FieldDescription>
              </Field>
            </> : <>
              <AuthField id="reset-code" label="재설정 코드" autoComplete="one-time-code" autoCapitalize="none"
                spellCheck={false} maxLength={128} required onInput={clearError} />
              <SecretField id="new-password" label="새 비밀번호" hint={passwordHint} autoComplete="new-password"
                error={fieldError} maxLength={256} required
                onInput={() => { setFieldError(""); clearError(); }} />
            </>}
            <AuthNotice error={error} />
            <AuthSubmit busy={busy}>{usePin ? (action === "rotate" ? "새 토큰 발급" : "토큰 확인") : "비밀번호 변경"}</AuthSubmit>
          </FieldGroup>
        </form>
        {options?.legacy_login && <Button type="button" variant="secondary" size="lg" className="w-full" disabled={busy}
          onClick={() => { clearError(); setFieldError(""); setLegacy((value) => !value); }}>
          {usePin ? "비밀번호 재설정하기" : "기존 PIN 계정의 토큰 복구"}
        </Button>}
      </div>
    </AuthScreen>
  );
}
