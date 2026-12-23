import { Daymark } from "@/components/shared/daymark";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import {
  InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput,
} from "@/components/ui/input-group";
import { api } from "@/lib/api";
import type { SocialProvider } from "@/features/auth/lib/social-auth";

export interface SessionResult {
  access_token: string;
  role: string;
}

const actionLink = "inline-flex min-h-11 items-center rounded-md text-st11 font-medium text-accent-foreground hover:underline hover:underline-offset-4 focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]";

export function AccountLink({ href, children, prefetch }: { href: string; children: ReactNode; prefetch?: boolean }) {
  return <Link href={href} prefetch={prefetch} className={actionLink}>{children}</Link>;
}

export function AuthScreen({ title, description, children, footer }: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="wm-settings auth-surface wm-rails flex min-h-dvh flex-col bg-background md:py-14">
      <div className="my-auto w-full shrink-0">
        <div className="wm-stripe" aria-hidden />
        <div className="grid w-full break-keep md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
          <div className="border-b border-line md:flex md:justify-end md:border-r md:border-b-0">
            <div className="mx-auto w-full max-w-[28rem] px-6 py-3 md:mx-0 md:max-w-[21rem] md:py-10 lg:py-12">
              <header className="flex items-center justify-between">
                <Daymark variant="welcome" />
                <div className="md:absolute md:top-2 md:right-8"><ThemeToggle /></div>
              </header>
              <p className="mt-4 hidden text-t6 text-body md:block">오늘 할 일을 정리하고<br />끝낸 일은 업무일지에 남겨요.</p>
            </div>
          </div>
          <section aria-labelledby="auth-title" className="mx-auto grid w-full max-w-[28rem] min-w-0 gap-6 px-6 py-7 md:mx-0 md:px-8 md:py-10 lg:max-w-[31rem] lg:p-12">
            <header className="grid gap-2">
              <h1 id="auth-title" className="text-2xl leading-8 font-bold tracking-[-0.015em] text-balance sm:text-3xl sm:leading-10">{title}</h1>
              {description && <p className="text-t6 text-body">{description}</p>}
            </header>
            <div className="grid min-w-0 gap-5">{children}</div>
            {footer && <footer className="flex flex-wrap gap-x-6 border-t pt-2">{footer}</footer>}
          </section>
        </div>
        <div className="wm-stripe" aria-hidden />
      </div>
    </main>
  );
}

function FieldMessage({ id, hint, error }: { id: string; hint?: string; error?: string }) {
  if (error) return <FieldError id={id + "-details"}>{error}</FieldError>;
  return hint ? <FieldDescription id={id + "-details"}>{hint}</FieldDescription> : null;
}

export function AuthField({ id, label, hint, error, className, ...props }: ComponentProps<typeof Input> & {
  id: string;
  label: string;
  hint?: string;
  error?: string;
}) {
  return (
    <Field className="gap-2" data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} name={id} aria-describedby={error || hint ? `${id}-details` : undefined}
        aria-invalid={error ? true : undefined} className={className} {...props} />
      <FieldMessage id={id} error={error} hint={hint} />
    </Field>
  );
}

export function SecretField({ id, label, hint, error, className, ...props }: Omit<ComponentProps<typeof Input>, "type"> & {
  id: string;
  label: string;
  hint?: string;
  error?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <Field className="gap-2" data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <InputGroup className="auth-secret min-h-10">
        <InputGroupInput id={id} name={id} type={visible ? "text" : "password"}
          aria-describedby={error || hint ? `${id}-details` : undefined}
          aria-invalid={error ? true : undefined} className={className} {...props} />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-sm" className="size-10" disabled={props.disabled}
            aria-label={`${label} 표시`} aria-pressed={visible} aria-controls={id}
            onClick={() => setVisible((value) => !value)}>
            {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <FieldMessage id={id} error={error} hint={hint} />
    </Field>
  );
}

export const loginIdHint = "영문 또는 숫자로 시작하고, 영문·숫자·점·밑줄·하이픈을 사용해 3~40자로 입력해 주세요.";
export const passwordHint = "12~128자로 입력해 주세요.";

export function loginIdError(value: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$/.test(value) ? "" : loginIdHint;
}

export function passwordError(value: string) {
  const length = [...value].length;
  return value.trim() && length >= 12 && length <= 128 ? "" : "공백만으로 만들 수 없어요. 비밀번호를 12~128자로 입력해 주세요.";
}

export function focusField(form: HTMLFormElement, name: string) {
  (form.elements.namedItem(name) as HTMLInputElement | null)?.focus();
}

export function AuthNotice({ error, status }: { error?: string; status?: string }) {
  if (error) return <Alert variant="destructive">{error}</Alert>;
  if (status) return <Alert role="status">{status}</Alert>;
  return null;
}

export function AuthSubmit({ busy, children, disabled }: { busy: boolean; children: ReactNode; disabled?: boolean }) {
  return (
    <Button type="submit" size="lg" data-product-size="xl" className="w-full" aria-busy={busy} disabled={busy || disabled}>
      {busy ? "처리 중…" : children}
    </Button>
  );
}

export function useAuthRequest() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(run: () => Promise<void>, fallback: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (cause) {
      const response = cause as { status?: number; message?: string } | null;
      setError(response?.status === 422 ? "입력한 값의 형식과 길이를 확인해 주세요."
        : response?.status && response.status < 500 ? response.message || fallback : fallback);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return { busy, error, clearError: () => setError(""), submit };
}

export type RegistrationMode = "open" | "invite" | "closed";
export type AuthOptions = {
  registration: RegistrationMode;
  legacy_login: boolean;
  setup_required: boolean;
  setup_available?: boolean;
  providers: SocialProvider[];
};

export function useAuthOptions() {
  const [options, setOptions] = useState<AuthOptions | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api<AuthOptions>("/auth/options", { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setOptions(value); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [version]);
  return { options, failed, retry: () => { setFailed(false); setVersion((previous) => previous + 1); } };
}

export function SetupRequired() {
  return (
    <div className="grid gap-4">
      <Alert role="status">아직 최초 관리자가 설정되지 않았어요. 설치 운영자가 먼저 설정을 마쳐야 사용할 수 있어요.</Alert>
      <Button asChild size="lg" data-product-size="xl">
        <Link href="/setup">최초 설정으로 이동</Link>
      </Button>
    </div>
  );
}

export function PolicyNotice({ retry }: { retry: () => void }) {
  return (
    <Alert className="grid gap-2" variant="destructive">
      <p>가입 및 로그인 설정을 불러오지 못했어요.</p>
      <Button type="button" variant="outline" className="justify-self-start" onClick={retry}>다시 확인</Button>
    </Alert>
  );
}

export const AUTHENTICATED_HOME = "/workspaces";
