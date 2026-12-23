"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import {
  AccountLink, AuthField, focusField, AuthNotice, AuthScreen, AuthSubmit, PolicyNotice, SecretField, SetupRequired,
  AUTHENTICATED_HOME, useAuthOptions, useAuthRequest, type SessionResult,
} from "@/features/auth/components/auth-screen";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { api, saveJwt } from "@/lib/api";
import { isSocialProvider, socialProviderLabels, startSocialAuth, type SocialProvider } from "@/features/auth/lib/social-auth";

export default function LoginScreen() {
  const router = useRouter();
  const { options, failed, retry } = useAuthOptions();
  const [nameError, setNameError] = useState("");
  const [legacy, setLegacy] = useState(false);
  const usePin = legacy && options?.legacy_login === true;
  const { busy, error, clearError, submit } = useAuthRequest();
  const providers = options?.providers ?? [];

  if (options?.setup_required) {
    return <AuthScreen title="최초 설정이 필요해요"><SetupRequired /></AuthScreen>;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const identifier = String(values.get("username") ?? "").trim();
    if (!identifier) {
      setNameError(usePin ? "이름 또는 8자리 토큰을 입력해 주세요." : "로그인에 사용할 아이디를 입력해 주세요.");
      focusField(event.currentTarget, "username");
      return;
    }
    const secret = usePin
      ? { pin: String(values.get("pin") ?? "") }
      : { password: String(values.get("password") ?? "") };
    void submit(async () => {
      const session = await api<SessionResult>("/auth/login", {
        method: "POST", body: JSON.stringify({ identifier, ...secret }),
      });
      saveJwt(session.access_token);
      const connect = new URLSearchParams(window.location.search).get("connect");
      router.replace(connect && isSocialProvider(connect) ? "/account#social-login" : AUTHENTICATED_HOME);
    }, "로그인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.");
  }

  return (
    <AuthScreen title={usePin ? "기존 계정으로 로그인" : "로그인"}
      footer={<>
        <AccountLink href={usePin ? "/recover?mode=pin" : "/recover"}>
          {usePin ? "기존 토큰 복구" : "비밀번호 재설정"}
        </AccountLink>
        {options?.registration === "open" && <AccountLink href="/register">회원가입</AccountLink>}
        {options?.registration === "invite" && <AccountLink href="/register">초대 코드로 가입</AccountLink>}
      </>}>
      <div className="grid gap-4">
        {failed && <PolicyNotice retry={retry} />}
        <form onSubmit={handleSubmit} key={usePin ? "pin" : "password"} aria-busy={busy}>
          <FieldGroup className="gap-4">
            <AuthField id="username" label={usePin ? "이름 또는 8자리 토큰" : "아이디 또는 이메일"}
              autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={254}
              error={nameError} onInput={() => { setNameError(""); clearError(); }} />
            {usePin
              ? <SecretField id="pin" label="PIN" hint="숫자 6자리" inputMode="numeric" autoComplete="current-password"
                  pattern="[0-9]{6}" maxLength={6} required onInput={clearError} />
              : <SecretField id="password" label="비밀번호" autoComplete="current-password" maxLength={256}
                  required onInput={clearError} />}
            <AuthNotice error={error} />
            <AuthSubmit busy={busy}>로그인</AuthSubmit>
          </FieldGroup>
        </form>
        {options?.legacy_login && <div className="flex">
          <Button type="button" variant="ghost" className="h-11 px-0 text-body hover:bg-transparent hover:underline hover:underline-offset-4"
            disabled={busy} onClick={() => { clearError(); setNameError(""); setLegacy((value) => !value); }}>
            {usePin ? "아이디와 비밀번호로 로그인" : "기존 PIN으로 로그인"}
          </Button>
        </div>}
        {!usePin && providers.length > 0 && <SocialLogin providers={providers} passwordBusy={busy} />}
      </div>
    </AuthScreen>
  );
}

function SocialLogin({ providers, passwordBusy }: { providers: SocialProvider[]; passwordBusy: boolean }) {
  const { busy, error, submit } = useAuthRequest();
  const [pending, setPending] = useState<SocialProvider>();

  function signIn(provider: SocialProvider) {
    if (busy || pending || passwordBusy) return;
    setPending(provider);
    void submit(async () => {
      try {
        await startSocialAuth(provider, { action: "login" });
      } catch (cause) {
        setPending(undefined);
        throw cause;
      }
    }, "외부 로그인 화면을 열지 못했어요. 다시 시도해 주세요.");
  }

  return (
    <section className="grid gap-3 border-t pt-4" aria-labelledby="social-title">
      <div className="grid gap-1">
        <h2 id="social-title" className="text-t6 font-semibold">연결된 계정으로 로그인</h2>
        <p className="text-t7 text-body">처음이라면 아이디와 비밀번호로 로그인한 뒤 내 계정에서 연결해 주세요.</p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2">
        {providers.map((provider) => (
          <Button key={provider} type="button" variant="outline" className="h-11"
            onClick={() => signIn(provider)} disabled={pending !== undefined || passwordBusy} aria-busy={pending === provider || undefined}>
            {pending === provider ? "이동 중…" : `${socialProviderLabels[provider]}로 로그인`}
          </Button>
        ))}
      </div>
      <AuthNotice error={error} />
    </section>
  );
}
