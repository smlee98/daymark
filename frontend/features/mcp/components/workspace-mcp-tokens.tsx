import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useCallback, useEffect, useId, useReducer, useRef, useState, type FormEvent } from "react";
import { KeyRound, Plus } from "lucide-react";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, AUTH_CHANGED } from "@/lib/api";
import { useFeatures } from "@/hooks/use-features";

type Scope = "read" | "write";
type Token = {
  id: string; name: string; scope: Scope; expires_at: string; created_at: string; revoked_at: string | null;
};
const scopeNames: Record<Scope, string> = { read: "읽기", write: "읽기 및 쓰기" };
const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });

export default function WorkspaceMcpTokens({ route }: { route: string }) {
  const { features } = useFeatures();
  const [version, reset] = useReducer((value: number) => value + 1, 0);
  useEffect(() => {
    const clear = () => reset();
    window.addEventListener(AUTH_CHANGED, clear);
    window.addEventListener("pagehide", clear);
    return () => {
      window.removeEventListener(AUTH_CHANGED, clear);
      window.removeEventListener("pagehide", clear);
    };
  }, []);
  return features?.mcp.enabled ? <TokenEditor key={route + ":" + version + ":" + features.mcp.usable}
    path={route + "/mcp-tokens"} usable={features.mcp.usable} /> : null;
}

function TokenEditor({ path, usable }: { path: string; usable: boolean }) {
  const [tokens, setTokens] = useState<Token[]>();
  const [busy, setBusy] = useState(true);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<Scope>("read");
  const [days, setDays] = useState("30");
  const [secret, setSecret] = useState("");
  const [confirm, setConfirm] = useState<Token>();
  const [notice, setNotice] = useState("");
  const controller = useRef<AbortController | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const secretInput = useRef<HTMLInputElement>(null);
  const issueTrigger = useRef<HTMLButtonElement>(null);
  const revokeCancel = useRef<HTMLButtonElement>(null);
  const id = useId();
  const validDays = !!days && Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 90;

  useEffect(() => {
    if (creating) nameInput.current?.focus();
    else if (secret) secretInput.current?.focus();
    else if (confirm) revokeCancel.current?.focus();
  }, [creating, secret, confirm]);

  async function run(action: (signal: AbortSignal) => Promise<void>, failure: string) {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted) return;
    setBusy(true);
    setError(undefined);
    setNotice("");
    try {
      await action(signal);
    } catch {
      if (!signal.aborted) setError(failure);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  const load = useCallback((signal: AbortSignal) =>
    api<Token[]>(path, { signal, cache: "no-store" }), [path]);

  const updateTokens = useCallback((data: Token[]) => {
    setNow(Date.now());
    setTokens(data);
  }, []);

  async function reload(signal: AbortSignal) {
    const data = await load(signal);
    if (!signal.aborted) updateTokens(data);
  }

  useEffect(() => {
    const pending = new AbortController();
    const { signal } = pending;
    controller.current = pending;
    void load(signal).then(data => {
      if (!signal.aborted) updateTokens(data);
    }).catch(() => {
      if (!signal.aborted) setError("토큰 목록을 불러오지 못했어요.");
    }).finally(() => {
      if (!signal.aborted) setBusy(false);
    });
    return () => pending.abort();
  }, [load, updateTokens]);

  useEffect(() => {
    let nextExpiry = Infinity;
    for (const token of tokens ?? []) {
      if (token.revoked_at) continue;
      const expiry = Date.parse(token.expires_at);
      if (expiry > now) nextExpiry = Math.min(nextExpiry, expiry);
    }
    if (!Number.isFinite(nextExpiry)) return;
    // The browser accepts delays up to the maximum signed 32-bit integer.
    const delay = Math.min(2_147_483_647, Math.max(0, nextExpiry - Date.now()));
    const timer = window.setTimeout(() => setNow(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [now, tokens]);

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!usable || busy || !tokens || !name.trim() || !validDays) return;
    setSecret("");
    void run(async (signal) => {
      // Never put the one-time response into a query or mutation cache.
      const { token, ...entry } = await api<Token & { token: string }>(path, {
        method: "POST", signal, cache: "no-store",
        body: JSON.stringify({ name: name.trim(), scope, expires_in_days: Number(days) }),
      });
      if (signal.aborted) return;
      setSecret(token);
      updateTokens([...tokens, entry]);
      setCreating(false);
    }, "토큰을 발급하지 못했어요. 다시 시도하기 전에 목록을 확인해 주세요.");
  }

  function revoke() {
    if (!confirm || busy) return;
    setSecret("");
    void run(async (signal) => {
      await api<void>(path + "/" + encodeURIComponent(confirm.id), { method: "DELETE", signal, cache: "no-store" });
      if (signal.aborted) return;
      setConfirm(undefined);
      // Clear any obsolete active row even if the next read fails.
      setTokens(undefined);
      await reload(signal);
      if (!signal.aborted) {
        setNotice("토큰을 폐기했어요.");
        requestAnimationFrame(() => issueTrigger.current?.focus());
      }
    }, "폐기 이후 상태를 확인하지 못했어요. 목록을 다시 확인해 주세요.");
  }

  function cancelRevoke() {
    const key = confirm?.id;
    setConfirm(undefined);
    setError(undefined);
    requestAnimationFrame(() => document.getElementById(id + "-revoke-" + key)?.focus());
  }

  function backToList() {
    setSecret("");
    setCreating(false);
    setError(undefined);
    requestAnimationFrame(() => issueTrigger.current?.focus());
  }

  const issueButton = usable && <Button ref={issueTrigger} type="button" disabled={busy} onClick={() => {
    setName("");
    setScope("read");
    setDays("30");
    setNotice("");
    setError(undefined);
    setCreating(true);
  }}><Plus aria-hidden />새 토큰 발급</Button>;
  const step = creating ? "issue" : confirm ? "revoke" : secret ? "secret" : "list";
  if (!usable && !error && !tokens?.some(token => !token.revoked_at && Date.parse(token.expires_at) > now) && !notice) return null;
  return <section aria-label="공간 MCP 토큰" className="wm-settings flex min-h-0 min-w-0 flex-col gap-2"
    onKeyDown={event => {
      if (event.key !== "Escape" || event.nativeEvent.isComposing || busy || step === "list") return;
      if (confirm) cancelRevoke();
      else backToList();
    }}>
    <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
      <h2 className="text-t5 font-semibold">공간 MCP 토큰</h2>
      {step === "list" && !!tokens?.length && issueButton}
    </div>
    <ScrollArea key={step} className="wm-collection">
      {error && <Alert variant="destructive" className="grid gap-2">
        {error}
        <Button type="button" variant="outline" className="justify-self-start" disabled={busy}
          onClick={() => void run(reload, "토큰 목록을 불러오지 못했어요.")}>목록 새로고침</Button>
      </Alert>}
      {notice && <p role="status" className="text-st11 text-body">{notice}</p>}
      {busy && !tokens && <ListLoading>토큰 목록을 확인하고 있어요.</ListLoading>}
      {tokens && creating && <form aria-label="토큰 발급" className="grid min-w-0 gap-3" onSubmit={create}>
        <Label htmlFor={id + "-name"}>토큰 이름</Label>
        <Input ref={nameInput} id={id + "-name"} maxLength={80} required value={name} disabled={busy} onChange={e => setName(e.target.value)} />
        <fieldset className="grid gap-2" disabled={busy}>
          <legend className="mb-2 text-st11 font-semibold">토큰 권한</legend>
          <RadioGroup aria-label="토큰 권한" value={scope} disabled={busy}
            onValueChange={value => setScope(value === "write" ? "write" : "read")}>
            {(["read", "write"] as const).map(value => <Label key={value} htmlFor={id + value} className="min-h-9">
              <RadioGroupItem id={id + value} value={value} />{scopeNames[value]}
            </Label>)}
          </RadioGroup>
          <p className="text-t7 text-body">읽기는 이 공간에서 접근 가능한 항목에 한정돼요. 쓰기는 나만 보는 기록·할 일 추가에 사용할 수 있어요.</p>
        </fieldset>
        <Label htmlFor={id + "-days"}>만료까지 일수 (1~90일)</Label>
        <Input id={id + "-days"} type="number" min={1} max={90} required value={days} disabled={busy}
          onChange={e => setDays(e.target.value)} />
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={busy} onClick={backToList}>취소</Button>
          <Button type="submit" aria-busy={busy} disabled={busy || !name.trim() || !validDays}>토큰 발급</Button>
        </div>
      </form>}
      {secret && <Alert role="status" className="grid min-w-0 gap-2">
        <p className="font-semibold">토큰은 지금만 표시돼요. 안전한 곳에 따로 저장하세요.</p>
        <Label htmlFor={id + "-secret"}>발급된 토큰</Label>
        <Input ref={secretInput} id={id + "-secret"} readOnly autoComplete="off" spellCheck={false} value={secret}
          onFocus={event => event.currentTarget.select()} />
        <p className="text-t7 text-body">MCP 클라이언트의 <code>/mcp</code> 연결에 발급한 토큰을 <code>Authorization: Bearer</code> 헤더로 설정하세요.</p>
        <Button type="button" variant="outline" className="justify-self-start" onClick={backToList}>토큰 숨기기</Button>
      </Alert>}
      {tokens && step === "list" && (
        tokens.length ? <ul aria-label="내 공간 MCP 토큰 목록" className="m-0 grid list-none divide-y p-0">
          {tokens.map(token => {
            const expired = Date.parse(token.expires_at) <= now;
            const state = token.revoked_at ? "폐기됨" : expired ? "만료됨" : usable ? "사용 중" : "일시 중지";
            return <li key={token.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3">
              <div className="grid min-w-0 gap-1.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <p className="font-semibold [overflow-wrap:anywhere]">{token.name}</p>
                  <Badge variant={usable && !token.revoked_at && !expired ? "secondary" : "outline"}>{state}</Badge>
                </div>
                <p className="text-t7 text-body">{scopeNames[token.scope]} · 만료 {date.format(new Date(token.expires_at))}</p>
              </div>
              {!token.revoked_at && !expired && <Button id={id + "-revoke-" + token.id} type="button" variant="outline" size="sm"
                disabled={busy} onClick={() => { setError(undefined); setNotice(""); setConfirm(token); }}>폐기 검토</Button>}
            </li>;
          })}
        </ul> : <EmptyList icon={KeyRound} message="이 공간에서 발급한 토큰이 없어요.">{issueButton}</EmptyList>
      )}
      {confirm && <div role="group" aria-label="토큰 폐기 확인" className="grid min-w-0 gap-3">
        <p className="text-st11 text-body [overflow-wrap:anywhere]">“{confirm.name}” 토큰을 폐기하면 이 토큰을 사용하던 외부 도구의 접근이 중단돼요.</p>
        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
          <Button ref={revokeCancel} type="button" variant="outline" disabled={busy} onClick={cancelRevoke}>취소</Button>
          <Button type="button" variant="destructive" aria-busy={busy} disabled={busy} onClick={revoke}>토큰 폐기</Button>
        </div>
      </div>}
    </ScrollArea>
  </section>;
}
