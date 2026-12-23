"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";

import {
  AccountLink, AuthField, AuthNotice, AuthScreen, AuthSubmit, SecretField,
  AUTHENTICATED_HOME, focusField, loginIdError, loginIdHint, passwordError, passwordHint, useAuthRequest, type SessionResult,
} from "@/features/auth/components/auth-screen";
import SocialConnections from "@/features/account/components/social-connections";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import Link from "next/link";
import { ArrowLeft, KeyRound, Mail, Plug, ShieldCheck } from "lucide-react";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { api, saveJwt } from "@/lib/api";
import { useFeatures } from "@/hooks/use-features";
import { useMe, type Me } from "@/hooks/use-me";

export default function AccountScreen() {
  const { me, loading } = useMe();
  if (!me) {
    return (
      <AuthScreen title="내 계정" footer={<AccountLink href="/login">로그인으로 돌아가기</AccountLink>}>
        <AuthNotice error={loading ? undefined : "계정을 불러오지 못했어요. 연결을 확인해 주세요."}
          status={loading ? "계정 정보를 확인하는 중이에요." : undefined} />
        {!loading && <Button type="button" variant="secondary" size="lg" className="mt-4 w-full"
          onClick={() => window.location.reload()}>다시 확인</Button>}
      </AuthScreen>
    );
  }
  return <main className="wm-settings wm-rails wm-content bg-background">
    <AccountPanel me={me} standalone />
  </main>;
}

export function AccountPanel({ me, standalone = false, changePin }: {
  me: Me; standalone?: boolean; changePin?: () => void;
}) {
  const { features, refresh } = useFeatures();
  const [loginId, setLoginId] = useState<string>();
  const [verifiedEmail, setVerifiedEmail] = useState<string>();
  const [passwordStatus, setPasswordStatus] = useState("");
  const [emailStatus, setEmailStatus] = useState("");

  const currentLoginId = loginId ?? me.login_id;
  const currentEmail = verifiedEmail ?? me.email;

  return (
    <div className="wm-account grid w-full min-w-0 grid-cols-1 gap-px border border-line lg:grid-cols-2">
      {standalone ? <header className="col-span-full grid gap-2 p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <Button asChild variant="ghost" className="-ml-2 w-fit px-2 text-body">
            <Link href={AUTHENTICATED_HOME}><ArrowLeft aria-hidden />업무 화면으로 돌아가기</Link>
          </Button>
          <ThemeToggle />
        </div>
        <h1 className="text-t3 font-bold tracking-tight sm:text-3xl">내 계정</h1>
        <p className="text-t6 text-body">로그인과 외부 도구 연결을 관리해요.</p>
      </header> : <header className="col-span-full px-4 py-3 text-st11 text-body sm:px-6">
        로그인과 보안 설정은 참여 중인 모든 공간에 적용돼요.
      </header>}
      <Card className="rounded-none">
        <CardHeader className="flex flex-row items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground">
            <ShieldCheck className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="text-t5 font-semibold [overflow-wrap:anywhere]">{me.display_name || me.name}</h2>
            <p className="text-t7 text-body">계정 정보</p>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="m-0 grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="grid gap-1 rounded-xl bg-muted/60 px-3 py-3">
              <dt className="text-t7 text-body">아이디</dt>
              <dd className="m-0 text-t6 font-semibold [overflow-wrap:anywhere]">{currentLoginId ?? "기존 PIN 계정"}</dd>
            </div>
            <div className="grid gap-1 rounded-xl bg-muted/60 px-3 py-3">
              <dt className="text-t7 text-body">이메일</dt>
              <dd className="m-0 text-t6 font-semibold [overflow-wrap:anywhere]">{currentEmail ?? "확인된 이메일 없음"}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
      <Card className="rounded-none">
        <CardHeader><h2 className="text-t5 font-semibold">로그인 및 보안</h2></CardHeader>
        <CardContent className="grid divide-y">
          {!currentLoginId && changePin && <div className="pb-4">
            <Button type="button" variant="outline" onClick={changePin}>PIN 변경</Button>
          </div>}
          <PasswordUpdate currentLoginId={currentLoginId} status={passwordStatus}
            onSuccess={(id) => {
              if (id) setLoginId(id);
              setPasswordStatus(id
                ? "이제 아이디와 비밀번호로 로그인할 수 있어요. 기존 PIN으로는 로그인할 수 없어요."
                : "비밀번호를 바꿨어요.");
            }} clearStatus={() => setPasswordStatus("")} />
          {currentLoginId && <EmailVerification currentEmail={currentEmail} status={emailStatus}
            onSuccess={(email) => {
              if (email) setVerifiedEmail(email);
              setEmailStatus(email ? "이메일을 확인했어요. 이제 이 이메일로도 로그인할 수 있어요."
                : "이메일을 확인했어요. 최신 주소를 보려면 화면을 다시 열어 주세요.");
            }} clearStatus={() => setEmailStatus("")} />}
        </CardContent>
      </Card>
      {currentLoginId && <SocialConnections loginId={currentLoginId} />}
      {features?.mcp && (features.mcp.enabled || features.mcp.opted_in) && <McpPreference
        key={me.id} optedIn={features.mcp.opted_in} allowed={features.mcp.enabled}
        usable={features.mcp.usable} refresh={refresh} />}
    </div>
  );
}

function AccountAction({ icon, title, description, status, action }: {
  icon: ReactNode; title: string; description: string; status?: string; action: ReactNode;
}) {
  return <section aria-label={title} className="grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0">
    <div className="flex flex-wrap items-start gap-x-4 gap-y-3 sm:items-center">
      <div className="flex min-w-0 flex-[1_1_14rem] items-start gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-body">{icon}</span>
        <div className="min-w-0">
          <h3 className="text-t6 font-semibold">{title}</h3>
          <p className="mt-0.5 text-t7 text-body">{description}</p>
        </div>
      </div>
      {action}
    </div>
    <AuthNotice status={status} />
  </section>;
}

function McpPreference({ optedIn, allowed, usable, refresh }: {
  optedIn: boolean; allowed: boolean; usable: boolean; refresh: () => Promise<void>;
}) {
  const descriptionId = useId();
  const { busy, error, submit } = useAuthRequest();
  function update(enabled: boolean) {
    void submit(async () => {
      await api("/me/mcp-preference", { method: "PUT", body: JSON.stringify({ enabled }) });
      await refresh();
    }, "MCP 사용 설정을 저장하지 못했어요.");
  }
  return <Card className="rounded-none">
    <CardHeader><h2 className="text-t5 font-semibold">외부 도구</h2></CardHeader>
    <CardContent className="grid gap-3">
      <label className="flex min-h-11 items-start gap-3">
        <Checkbox checked={optedIn} disabled={busy || (!allowed && !optedIn)}
          aria-describedby={descriptionId} className="mt-1"
          onCheckedChange={value => update(value === true)} />
        <span className="grid min-w-0 gap-1.5">
          <span className="text-sm font-semibold">MCP 사용</span>
          <span id={descriptionId} className="text-st11 text-body">
            {allowed ? "끄면 내 기존 토큰이 일시 중지돼요. 다시 켜면 폐기·만료되지 않은 토큰을 사용할 수 있어요."
              : "설치 관리자가 MCP 사용을 중지했어요."}
          </span>
        </span>
      </label>
      <AuthNotice error={error} />
      {usable && <McpTokenRotation />}
    </CardContent>
  </Card>;
}

function McpTokenRotation() {
  const { busy, error, clearError, submit } = useAuthRequest();
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");

  function close() {
    setOpen(false);
    setToken("");
    clearError();
  }

  function rotate() {
    void submit(async () => {
      const result = await api<{ token: string }>("/auth/rotate-token", { method: "POST" });
      setToken(result.token);
    }, "토큰을 발급하지 못했어요. 연결을 확인하고 다시 시도해 주세요.");
  }

  return <>
    <AccountAction icon={<Plug className="size-4" aria-hidden />} title="MCP 연결"
      description="외부 도구를 연결하는 데 쓰는 토큰을 관리해요."
      action={<Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setOpen(true)}>MCP 토큰 재발급</Button>} />
    {open && <WorkspaceDialog title="MCP 토큰 재발급" close={close} busy={busy}>
      <div className="grid gap-4">
        {token ? <>
          <p className="text-st11 text-body">이 토큰은 지금만 확인할 수 있어요. 연결한 도구에 새 토큰을 등록해 주세요.</p>
          <p role="status" className="grid gap-2 rounded-lg bg-muted p-3 text-st11">새 토큰
            <code className="font-semibold [overflow-wrap:anywhere]">{token}</code>
          </p>
          <Button variant="secondary" className="justify-self-end" onClick={close}>토큰 숨기기</Button>
        </> : <>
          <p className="text-st11 text-body">재발급하면 기존 토큰이 즉시 만료돼요. 연결한 도구에도 새 토큰을 등록해야 해요.</p>
          <AuthNotice error={error} />
          <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
            <Button type="button" variant="outline" data-initial-focus disabled={busy} onClick={close}>취소</Button>
            <Button type="button" variant="destructive" disabled={busy} aria-busy={busy} onClick={rotate}>기존 토큰 폐기 후 발급</Button>
          </div>
        </>}
      </div>
    </WorkspaceDialog>}
  </>;
}

function PasswordUpdate({ currentLoginId, status, onSuccess, clearStatus }: {
  currentLoginId?: string | null;
  status: string;
  onSuccess: (loginId?: string) => void;
  clearStatus: () => void;
}) {
  const { busy, error, clearError, submit } = useAuthRequest();
  const [fields, setFields] = useState<{ loginId?: string; password?: string }>({});
  const upgrade = !currentLoginId;
  const title = upgrade ? "아이디와 비밀번호 설정" : "비밀번호 변경";
  const [open, setOpen] = useState(false);
  function close() {
    setOpen(false);
    setFields({});
    clearError();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const newPassword = String(values.get("new-password") ?? "");
    const loginId = String(values.get("username") ?? "").trim().toLowerCase();
    const errors = { loginId: upgrade ? loginIdError(loginId) : "", password: passwordError(newPassword) };
    setFields(errors);
    if (errors.loginId || errors.password) {
      focusField(form, errors.loginId ? "username" : "new-password");
      return;
    }

    void submit(async () => {
      const session = await api<SessionResult>(upgrade ? "/auth/upgrade" : "/auth/change-password", {
        method: "POST",
        body: JSON.stringify(upgrade
          ? { login_id: loginId, old_pin: String(values.get("pin") ?? ""), new_password: newPassword }
          : { old_password: String(values.get("current-password") ?? ""), new_password: newPassword }),
      });
      saveJwt(session.access_token);
      form.reset();
      close();
      onSuccess(upgrade ? loginId : undefined);
    }, "계정 정보를 바꾸지 못했어요. 연결을 확인하고 다시 시도해 주세요.");
  }

  function clear(field?: "loginId" | "password") {
    if (field) setFields((previous) => ({ ...previous, [field]: "" }));
    clearError();
    clearStatus();
  }

  return <>
    <AccountAction icon={<KeyRound className="size-4" aria-hidden />} title="로그인 방식" status={status}
      description={upgrade ? "기존 PIN 대신 아이디와 비밀번호로 로그인할 수 있어요." : "현재 비밀번호를 확인한 뒤 새 비밀번호를 설정해요."}
      action={<Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setOpen(true)}>{title}</Button>} />
    {open && <WorkspaceDialog title={title} close={close} busy={busy}>
      <form className="grid gap-4" onSubmit={handleSubmit} aria-busy={busy}>
        {upgrade ? <>
          <p className="text-st11 text-body">업무 기록은 그대로 유지돼요. 전환 후에는 기존 PIN 대신 새 비밀번호를 사용해 주세요.</p>
          <AuthField id="username" data-initial-focus disabled={busy} label="새 아이디" hint={loginIdHint} autoComplete="username" autoCapitalize="none"
            spellCheck={false} maxLength={40} error={fields.loginId} required onInput={() => clear("loginId")} />
          <SecretField id="pin" disabled={busy} label="현재 PIN" hint="숫자 6자리" inputMode="numeric" autoComplete="current-password"
            pattern="[0-9]{6}" maxLength={6} required onInput={() => clear()} />
        </> : <>
          <input className="sr-only" aria-hidden="true" tabIndex={-1} name="username"
            value={currentLoginId ?? ""} autoComplete="username" readOnly />
          <SecretField id="current-password" data-initial-focus disabled={busy} label="현재 비밀번호" autoComplete="current-password"
            maxLength={256} required onInput={() => clear()} />
        </>}
        <SecretField id="new-password" disabled={busy} label="새 비밀번호" hint={passwordHint} autoComplete="new-password"
          maxLength={256} error={fields.password} required onInput={() => clear("password")} />
        <AuthNotice error={error} />
        <AuthSubmit busy={busy}>{upgrade ? "로그인 방식 전환" : "비밀번호 변경"}</AuthSubmit>
      </form>
    </WorkspaceDialog>}
  </>;
}

function EmailVerification({ currentEmail, status, onSuccess, clearStatus }: {
  currentEmail?: string | null;
  status: string;
  onSuccess: (email?: string) => void;
  clearStatus: () => void;
}) {
  const { busy, error, clearError, submit } = useAuthRequest();

  const [open, setOpen] = useState(false);
  const title = currentEmail ? "이메일 변경" : "이메일 확인";
  function close() {
    setOpen(false);
    clearError();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const code = String(new FormData(form).get("email-code") ?? "").trim();
    void submit(async () => {
      await api("/auth/verify-email", { method: "POST", body: JSON.stringify({ code }) });
      form.reset();
      const current = await api<{ email: string | null }>("/me").catch(() => null);
      close();
      onSuccess(current?.email ?? undefined);
    }, "이메일을 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.");
  }

  return <>
    <AccountAction icon={<Mail className="size-4" aria-hidden />} title="이메일 로그인" status={status}
      description="관리자가 발급한 코드로 확인한 이메일을 로그인에 사용할 수 있어요."
      action={<Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setOpen(true)}>{title}</Button>} />
    {open && <WorkspaceDialog title={title} close={close} busy={busy}>
      <form className="grid gap-4" onSubmit={handleSubmit} aria-busy={busy}>
        <AuthField id="email-code" data-initial-focus disabled={busy} label="이메일 확인 코드" autoComplete="one-time-code" autoCapitalize="none"
          spellCheck={false} maxLength={128} required onInput={() => { clearError(); clearStatus(); }} />
        <AuthNotice error={error} />
        <AuthSubmit busy={busy}>이메일 확인</AuthSubmit>
      </form>
    </WorkspaceDialog>}
  </>;
}
