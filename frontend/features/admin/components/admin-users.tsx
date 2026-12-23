import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Search } from "lucide-react";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Item, ItemActions, ItemContent, ItemGroup } from "@/components/ui/item";
import { EmptyList } from "@/components/shared/list-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useEffect, useRef, useState } from "react";

import { api, AUTH_CHANGED, type ApiError } from "@/lib/api";
import type { Me } from "@/hooks/use-me";
import { useFeatures } from "@/hooks/use-features";
import AdminAccountCodes from "@/features/admin/components/admin-account-codes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

interface Row {
  id: string;
  display_name: string;
  role: Role;
  status: string;
  login_id: string | null;
  mcp_opted_in: boolean;
  summaries_total: number;
  open_issues: number;
  active_goals: number;
  last_active_at: string | null;
}


const roles = { user: "사용자", admin: "관리자", root: "최고 관리자" };
type Role = keyof typeof roles;
type Change = { role: Role } | { status: "active" | "disabled" };

type Request = { row: Row; patch?: Change; trigger: HTMLElement | null };

function question(patch?: Change) {
  if (!patch) return "기존 MCP 토큰을 폐기하고 새 토큰을 발급할까요?";
  if ("role" in patch) return roles[patch.role] + " 권한을 부여할까요?";
  return patch.status === "active" ? "계정을 활성화할까요?" : "계정을 비활성화할까요?";
}

export default function AdminUsers({ me }: { me: Me }) {
  const { features } = useFeatures();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [revision, setRevision] = useState(0);
  const [request, setRequest] = useState<Request | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [token, setToken] = useState<{ id: string; value: string } | null>(null);
  const tokenTrigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);

  function deny() {
    pending.current?.abort();
    setRequest(null);
    setSearch("");
    setStatus("all");
    setToken(null);
    setRows(null);
    setBusy(false);
    setError("사용자 관리 권한을 확인할 수 없어요.");
  }

  function reload() {
    setRows(null);
    setToken(null);
    setError("");
    setRevision(value => value + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    window.addEventListener(AUTH_CHANGED, deny);
    api<Row[]>("/admin/users", { signal, cache: "no-store" })
      .then(result => { if (!signal.aborted) setRows(result); })
      .catch((ex: ApiError) => {
        if (signal.aborted) return;
        if ([401, 403].includes(ex.status)) deny();
        else setError("사용자 목록을 불러오지 못했어요.");
      });
    return () => {
      controller.abort();
      window.removeEventListener(AUTH_CHANGED, deny);
    };
  }, [revision]);

  async function change(row: Row, patch?: Change) {
    const signal = pending.current?.signal;
    if (busy || !signal || signal.aborted) return;
    setBusy(true);
    setToken(null);
    setError("");
    const path = "/admin/users/" + encodeURIComponent(row.id);
    try {
      if (patch) {
        await api(path, { method: "PATCH", body: JSON.stringify(patch), signal });
        if (!signal.aborted) reload();
      } else {
        const result = await api<{ token: string }>(path + "/rotate-token", { method: "POST", signal, cache: "no-store" });
        if (!signal.aborted) setToken({ id: row.id, value: result.token });
      }
    } catch (e) {
      if (signal.aborted) return;
      if ([401, 403, 404].includes((e as ApiError).status)) deny();
      else setError("변경 결과를 확인하지 못했어요. 사용자 목록을 다시 확인해 주세요.");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  if (!rows && !error) return <div role="status" className="grid gap-3">
    <span className="sr-only">사용자 목록을 불러오고 있어요.</span>
    <Skeleton className="h-6 w-36" />
    <Skeleton className="h-24 w-full" />
  </div>;
  const term = search.trim().toLocaleLowerCase();
  const visible = rows?.filter(row => (status === "all" || row.status === status)
    && [row.display_name, row.login_id].some(value => value?.toLocaleLowerCase().includes(term))) ?? [];
  return <section className="wm-settings @container grid min-w-0 gap-4" aria-label="설치 사용자">
    {error && <Alert variant="destructive" className="grid gap-2">
      <p>{error}</p>
      <Button type="button" variant="outline" className="justify-self-start" onClick={reload}>다시 시도</Button>
    </Alert>}
    {rows && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-t5 font-semibold">사용자 목록 <span className="text-primary tabular-nums">{rows.length}명</span></h2>
        {me.role === "root" && <AdminAccountCodes rows={rows} selfId={me.id} onAccessDenied={deny} />}
      </div>
      <div className="grid min-w-0 gap-2 @md:grid-cols-[minmax(0,1fr)_9rem]">
        <InputGroup className="h-10 min-w-0">
          <InputGroupInput type="search" aria-label="사용자 검색" placeholder="이름 또는 아이디 검색"
            value={search} onChange={event => setSearch(event.target.value)} />
          <InputGroupAddon><Search aria-hidden /></InputGroupAddon>
        </InputGroup>
        <FieldSelect aria-label="계정 상태 필터" value={status} onValueChange={setStatus}>
          <Choice value="all">모든 상태</Choice>
          <Choice value="active">활성</Choice>
          <Choice value="disabled">비활성</Choice>
        </FieldSelect>
      </div>
      {!rows.length ? <EmptyList icon={Search} message="등록된 사용자가 없어요." />
        : !visible.length && <EmptyList icon={Search} message="조건에 맞는 사용자가 없어요.">
          <Button type="button" size="sm" variant="outline" onClick={() => { setSearch(""); setStatus("all"); }}>검색 조건 초기화</Button>
        </EmptyList>}
      {!!visible.length && <ItemGroup aria-label="사용자 검색 결과" className="min-w-0 gap-0 wm-item-rows border-y border-line">
        {visible.map(row => {
          const other = row.id !== me.id && row.role !== "root";
          const active = row.status === "active";
          return <Item key={row.id} role="listitem"
            className="grid min-w-0 items-center gap-3 px-0 py-4 [overflow-wrap:anywhere] @3xl:grid-cols-[minmax(0,1fr)_auto_auto] @3xl:gap-x-5">
            <ItemContent className="min-w-0">
              <h3 className="flex flex-wrap items-center gap-2 text-st10 font-semibold">
                {row.display_name}
                <Badge aria-hidden="true" variant={active ? "secondary" : "outline"}>{active ? "활성" : "비활성"}</Badge>
              </h3>
              <p className="text-st11 text-body">{row.login_id ?? "기존 PIN 계정"}<span className="sr-only"> · {active ? "활성" : "비활성"}</span></p>
              <p className="text-t7 text-body tabular-nums">업무 {row.summaries_total} · 미해결 이슈 {row.open_issues} · 진행 중 목표 {row.active_goals}</p>
            </ItemContent>
            {other && me.role === "root" ? <div className="flex items-center gap-2 text-st11 text-body">
              <span aria-hidden>권한</span>
              <FieldSelect id={"role-" + row.id} className="w-auto" aria-label={row.display_name + " 권한"} disabled={busy} value={row.role}
                onValueChange={nextValue => setRequest({ row, patch: { role: nextValue as Role },
                  trigger: document.getElementById("role-" + row.id) })}>
                {(Object.keys(roles) as Role[]).map(role => <Choice key={role} value={role}>{roles[role]}</Choice>)}
              </FieldSelect>
            </div> : <span className="text-st11 text-body">{roles[row.role]}</span>}
            {other && <ItemActions className="flex-wrap">
              <Button type="button" variant="outline" disabled={busy}
                onClick={event => setRequest({ row, patch: { status: active ? "disabled" : "active" }, trigger: event.currentTarget })}>{active ? "비활성화" : "활성화"}</Button>
              {features?.mcp.enabled && row.mcp_opted_in && <Button type="button" variant="outline" disabled={busy || !active}
                onClick={event => { tokenTrigger.current = event.currentTarget; setRequest({ row, trigger: event.currentTarget }); }}>MCP 토큰 재발급</Button>}
            </ItemActions>}
          </Item>;
        })}
      </ItemGroup>}
    </>}
    {features?.mcp.enabled && token && rows?.some(row => row.id === token.id && row.mcp_opted_in) &&
      <WorkspaceDialog title="새 MCP 토큰" close={() => setToken(null)} returnTo={tokenTrigger}>
        <div className="grid min-w-0 gap-4">
          <p role="status" className="text-st11 text-body">새 토큰은 지금만 표시돼요. 당사자에게 안전한 경로로 전달해 주세요.</p>
          <code className="rounded-xl bg-muted p-3 text-st11 break-all select-all">{token.value}</code>
          <Button type="button" data-initial-focus variant="outline" className="justify-self-end" onClick={() => setToken(null)}>토큰 숨기기</Button>
        </div>
      </WorkspaceDialog>}
    {request && <AlertDialog open onOpenChange={open => { if (!open) setRequest(null); }}>
      <AlertDialogContent onCloseAutoFocus={event => {
        event.preventDefault();
        request.trigger?.focus();
      }}>
        <AlertDialogHeader>
          <AlertDialogTitle>{question(request.patch)}</AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">
            {request.row.display_name} ({request.row.login_id ?? "기존 PIN 계정"})
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>취소</AlertDialogCancel>
          <AlertDialogAction disabled={busy} onClick={() => void change(request.row, request.patch)}>확인</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>}
  </section>;
}
