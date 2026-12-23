import { KeyRound } from "lucide-react";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { api, type ApiError } from "@/lib/api";

type Kind = "invite" | "reset" | "email";
type Account = {
  id: string;
  display_name: string;
  role: string;
  status: string;
  login_id: string | null;
};
type Code = { code: string; expires_at: string };

const purposes: Record<Kind, string> = {
  invite: "가입 초대",
  reset: "비밀번호 재설정",
  email: "로그인 이메일 확인",
};

type AccountCodeProps = { rows: Account[]; selfId: string; onAccessDenied: () => void };

export default function AdminAccountCodes(props: AccountCodeProps) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <KeyRound aria-hidden />계정 코드 발급
    </Button>
    {open && <IssueCodeDialog {...props} close={() => setOpen(false)} />}
  </>;
}

// Unmounting clears both the verified recipient and any one-time code.
function IssueCodeDialog({ rows, selfId, onAccessDenied, close }: AccountCodeProps & { close: () => void }) {
  const id = useId();
  const [invite, setInvite] = useState(false);
  const [kind, setKind] = useState<Kind | "">("");
  const [userId, setUserId] = useState("");
  const [email, setEmail] = useState("");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<Code | null>(null);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const result = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ registration: string }>("/auth/options", { signal: controller.signal })
      .then(({ registration }) => setInvite(registration === "invite"))
      .catch(() => { /* An unavailable registration mode must not expose invites. */ });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (issued) result.current?.focus();
  }, [issued]);

  const targets = rows.filter(
    (row) => row.id !== selfId && row.status === "active" && row.login_id
      && (kind !== "reset" || row.role !== "root"),
  );
  const target = targets.find((row) => row.id === userId);
  const targetRequired = kind === "reset" || kind === "email";
  const canIssue = !!kind && verified && (!targetRequired || !!target)
    && (kind !== "email" || !!email.trim());

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !canIssue || !kind || (kind === "invite" && !invite)) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await api<Code>("/admin/account-codes", {
        method: "POST",
        cache: "no-store",
        body: JSON.stringify({
          kind,
          ...(targetRequired && { user_id: target?.id }),
          ...(kind === "email" && { email: email.trim() }),
        }),
      });
      setIssued(next);
      setVerified(false);
    } catch (ex) {
      if ([401, 403].includes((ex as ApiError).status)) {
        onAccessDenied();
        return;
      }
      setError((ex as ApiError).message || "코드를 발급하지 못했어요.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <WorkspaceDialog title="계정 코드 발급" close={close} busy={busy}>
      <p className="mb-4 text-st11 text-body">신원을 확인한 사람에게만 일회용 코드를 안전한 경로로 전달하세요.</p>
      {issued ? (
        <div className="grid max-w-xl gap-2">
          <Alert role="status">
            {kind && purposes[kind]} 코드를 발급했어요. 이 화면을 닫으면 다시 볼 수 없어요.
          </Alert>
          <Field>
            <FieldLabel htmlFor={`${id}-code`}>일회용 코드</FieldLabel>
            <Input id={`${id}-code`} ref={result} readOnly value={issued.code}
              autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={`${id}-expiry`} />
            <FieldDescription id={`${id}-expiry`}>만료: {new Date(issued.expires_at).toLocaleString("ko-KR")}</FieldDescription>
          </Field>
          <Button type="button" variant="outline" className="justify-self-end" onClick={close}>코드 숨기기</Button>
        </div>
      ) : (
        <form className="grid max-w-xl gap-4" onSubmit={issue}>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor={`${id}-purpose`}>코드 용도</FieldLabel>
              <FieldSelect placeholder="선택해 주세요" data-initial-focus id={`${id}-purpose`} value={kind}
                required disabled={busy} onValueChange={nextValue => {
                  setKind(nextValue as Kind | "");
                  setError("");
                  setVerified(false);
                  setUserId("");
                  setEmail("");
                }}>
                {invite && <Choice value="invite">{purposes.invite}</Choice>}
                <Choice value="reset">{purposes.reset}</Choice>
                <Choice value="email">{purposes.email}</Choice>
              </FieldSelect>
            </Field>
            {targetRequired && (
              <Field>
                <FieldLabel htmlFor={`${id}-user`}>받을 계정</FieldLabel>
                <FieldSelect placeholder="선택해 주세요" id={`${id}-user`} value={target?.id ?? ""}
                  required disabled={busy || !targets.length} onValueChange={nextValue => {
                    setUserId(nextValue);
                    setVerified(false);
                  }} aria-describedby={`${id}-target-help`}>
                  {targets.map((row) => (
                    <Choice key={row.id} value={row.id}>{row.display_name} · {row.login_id}</Choice>
                  ))}
                </FieldSelect>
                <FieldDescription id={`${id}-target-help`}>
                  {targets.length ? "아이디로 전환한 활성 계정에만 발급할 수 있어요." : "발급할 수 있는 활성 계정이 없어요."}
                  {kind === "reset" && " 최고관리자 계정은 제외돼요."}
                </FieldDescription>
              </Field>
            )}
            {kind === "email" && (
              <Field>
                <FieldLabel htmlFor={`${id}-email`}>확인할 로그인 이메일</FieldLabel>
                <Input id={`${id}-email`} type="email" required maxLength={254} autoComplete="off"
                  value={email} disabled={busy} onChange={(event) => {
                    setEmail(event.target.value);
                    setVerified(false);
                  }} aria-describedby={`${id}-email-help`} />
                <FieldDescription id={`${id}-email-help`}>
                  주소 소유를 확인하세요. 코드는 확인한 이메일 주소로만 직접 전달하세요.
                </FieldDescription>
              </Field>
            )}
            {kind && (
              <Field orientation="horizontal" className="items-start">
                <Checkbox id={`${id}-verified`} checked={verified} required disabled={busy}
                  onCheckedChange={(event) => setVerified((event === true))} />
                <FieldLabel htmlFor={`${id}-verified`}>{kind === "email" ? "받는 사람의 신원과 이메일 주소 소유를 확인했어요." : "받는 사람의 신원을 확인했어요."}</FieldLabel>
              </Field>
            )}
          </FieldGroup>
          {error && <Alert variant="destructive">{error}</Alert>}
          {targetRequired && (
            <p className="text-st11 text-body">다시 발급하면 이 계정의 이전 같은 용도 코드는 사용할 수 없어요.</p>
          )}
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>취소</Button>
            <Button type="submit" disabled={busy || !canIssue} aria-busy={busy}>코드 발급</Button>
          </div>
        </form>
      )}
    </WorkspaceDialog>
  );
}
