import { useEffect, useRef, useState, type FormEvent } from "react";

import { AuthNotice, AuthSubmit, SecretField, useAuthOptions, useAuthRequest } from "@/features/auth/components/auth-screen";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { socialProviderLabels, socialProviders, startSocialAuth, type SocialProvider } from "@/features/auth/lib/social-auth";

export default function SocialConnections({ loginId }: { loginId: string }) {
  const { options, failed: optionsFailed, retry } = useAuthOptions();
  const { busy, error, clearError, submit } = useAuthRequest();
  const [linked, setLinked] = useState<string[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const [selected, setSelected] = useState<SocialProvider>();
  const [status, setStatus] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const actionButton = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api<{ linked: string[] }>("/auth/social/links", { signal: controller.signal, cache: "no-store" })
      .then((result) => {
        if (!controller.signal.aborted) setLinked(result.linked);
      })
      .catch(() => { if (!controller.signal.aborted) setLoadFailed(true); });
    return () => controller.abort();
  }, [loadVersion]);

  const allowed = options?.providers ?? [];
  const providers = socialProviders.filter((provider) => allowed.includes(provider) || linked?.includes(provider));
  if (!providers.length && !loadFailed && !optionsFailed && !status) return null;
  const unlinking = !!selected && !!linked?.includes(selected);

  function close() {
    setSelected(undefined);
    clearError();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !linked || !(unlinking || allowed.includes(selected))) return;
    const currentForm = event.currentTarget;
    const password = String(new FormData(currentForm).get("social-password") ?? "");
    const provider = selected;
    void submit(async () => {
      if (unlinking) {
        await api("/auth/social/" + provider, {
          method: "DELETE", body: JSON.stringify({ password }), cache: "no-store",
        });
        setLinked((current) => current?.filter((item) => item !== provider));
        setSelected(undefined);
        setStatus(socialProviderLabels[provider] + " 연결을 해제했어요.");
        requestAnimationFrame(() => { if (!actionButton.current?.isConnected) heading.current?.focus({ preventScroll: true }); });
      } else {
        await startSocialAuth(provider, { action: "link", password });
      }
    }, "소셜 로그인 설정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.");
    currentForm.reset();
  }

  return (
    <Card id="social-login" className="rounded-none" aria-labelledby="social-title">
      <CardHeader><h2 ref={heading} id="social-title" tabIndex={-1} className="text-t5 font-semibold">소셜 로그인</h2></CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-st11 text-body">연결한 계정으로도 로그인할 수 있어요. 연결을 해제해도 아이디와 비밀번호는 그대로 사용할 수 있어요.</p>
        <AuthNotice status={status} error={loadFailed || optionsFailed ? "소셜 로그인 설정을 모두 불러오지 못했어요." : undefined} />
        {(loadFailed || optionsFailed) && <Button type="button" variant="secondary" size="lg" onClick={() => {
          if (optionsFailed) retry();
          if (loadFailed) { setLoadFailed(false); setLoadVersion((value) => value + 1); }
        }}>소셜 로그인 설정 다시 확인</Button>}
        {!linked && !loadFailed && <AuthNotice status="연결 상태를 확인하고 있어요." />}
        {!!providers.length && !!linked && <ul className="m-0 grid list-none gap-2 p-0">
          {providers.map((provider) => {
            const label = socialProviderLabels[provider];
            const connected = linked.includes(provider);
            const active = allowed.includes(provider);
            return (
              <li key={provider} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2">
                <div className="grid gap-1">
                  <span className="font-semibold">{label}</span>
                  <span className="text-st11 text-body">
                    {connected ? active ? "연결됨" : "연결됨 · 현재 로그인에 사용 불가" : "연결되지 않음"}
                  </span>
                </div>
                <Button type="button" variant="outline" aria-haspopup="dialog"
                  aria-expanded={selected === provider} disabled={busy} onClick={(event) => {
                    actionButton.current = event.currentTarget;
                    clearError();
                    setStatus("");
                    if (selected === provider) setSelected(undefined);
                    else setSelected(provider);
                  }}>
                  {label} {connected ? "연결 해제" : "연결"}
                </Button>
              </li>
            );
          })}
        </ul>}
        {selected && <WorkspaceDialog title={socialProviderLabels[selected] + (unlinking ? " 연결을 해제할까요?" : " 계정을 연결할까요?")}
          close={close} busy={busy} returnTo={actionButton}>
          <form className="grid gap-4" onSubmit={handleSubmit} aria-busy={busy}>
            <input className="sr-only" aria-hidden="true" tabIndex={-1} name="username"
              value={loginId} autoComplete="username" readOnly />
            <SecretField id="social-password" data-initial-focus label="소셜 로그인 변경에 사용할 비밀번호" autoComplete="current-password"
              hint="이 업무관리 계정의 현재 비밀번호를 입력해 주세요."
              maxLength={256} disabled={busy} required onInput={clearError} />
            <AuthNotice error={error} />
            <AuthSubmit busy={busy}>{unlinking ? "연결 해제 확인" : "연결 계속하기"}</AuthSubmit>
            <Button type="button" variant="secondary" size="lg" disabled={busy} onClick={() => {
              close();
            }}>소셜 로그인 변경 취소</Button>
          </form>
        </WorkspaceDialog>}
      </CardContent>
    </Card>
  );
}
