import { useConfirmation } from "@/components/shared/confirmation";
import { useEffect, useId, useRef, useState } from "react";

import { SuccessNotice } from "@/components/shared/success-notice";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ListLoading } from "@/components/shared/list-state";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, AUTH_CHANGED, type ApiError } from "@/lib/api";
import { isConfigured, useFeatures } from "@/hooks/use-features";

interface McpStatus {
  enabled: boolean;
  work_guide: string;
  work_is_default: boolean;
  git_guide: string;
  git_is_default: boolean;
}

type Guide = "work" | "git";
type Action = { kind: "toggle" } | { kind: "save" | "reset"; guide: Guide };
const endpoint = "/admin/mcp";
const guideEditors = [
  { guide: "work", title: "업무기록 안내문", hint: "업무 기록 도구를 연결할 때 사용하는 안내문이에요. /mcp 및 /all/mcp에 적용돼요." },
  { guide: "git", title: "Git(형상관리) 안내문", hint: "Git 도구를 연결할 때 사용하는 안내문이에요. /git/mcp 및 /all/mcp에 적용돼요." },
] satisfies { guide: Guide; title: string; hint: string }[];

export default function AdminMcp() {
  const { ask, dialog } = useConfirmation();
  const { features, refresh } = useFeatures();
  const gitAvailable = isConfigured(features?.scm);
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<Guide, string>>>({});
  const [editing, setEditing] = useState<Guide | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const request = useRef<AbortController | null>(null);
  const id = useId();

  function fail(error: unknown, fallback: string) {
    if ([401, 403, 404].includes((error as ApiError)?.status)) {
      setStatus(null);
      setDrafts({});
      setEditing(null);
      setMessage("");
      setError("MCP 관리 권한을 확인할 수 없어요.");
    } else {
      setError(fallback);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    function lock() {
      controller.abort();
      pending.current = false;
      setBusy(false);
      fail({ status: 403 }, "");
    }
    window.addEventListener(AUTH_CHANGED, lock);
    api<McpStatus>(endpoint, { signal, cache: "no-store" })
      .then(result => { if (!signal.aborted) setStatus(result); })
      .catch(error => { if (!signal.aborted) fail(error, "MCP 상태를 불러오지 못했어요."); });
    return () => {
      controller.abort();
      window.removeEventListener(AUTH_CHANGED, lock);
    };
  }, [revision]);

  async function change(action: Action) {
    const signal = request.current?.signal;
    if (!status || !signal || signal.aborted || pending.current) return;
    if (action.kind === "reset" && !await ask("이 안내문을 기본값으로 되돌릴까요?")) return;
    if (signal.aborted || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    const suffix = action.kind === "toggle" ? "/enabled" : action.kind === "reset" ? "/guide/reset" : "/guide";
    const body = action.kind === "toggle" ? { enabled: !status.enabled } : {
      kind: action.guide,
      ...(action.kind === "save" && { guide: drafts[action.guide] ?? status[`${action.guide}_guide`] }),
    };
    try {
      const result = await api<McpStatus>(endpoint + suffix, {
        method: action.kind === "save" ? "PUT" : "POST",
        body: JSON.stringify(body),
        signal,
        cache: "no-store",
      });
      if (signal.aborted) return;
      setStatus(result);
      if (action.kind === "toggle") {
        setMessage(result.enabled ? "MCP 서버를 재개했어요." : "MCP 서버를 일시 중지했어요.");
        await refresh();
      } else {
        setDrafts(previous => ({ ...previous, [action.guide]: undefined }));
        setMessage(action.kind === "reset" ? "안내문을 기본값으로 복원했어요." : "안내문을 저장했어요. 다음 연결부터 적용돼요.");
      }
    } catch (error) {
      if (!signal.aborted) fail(error, action.kind === "toggle" ? "MCP 사용 상태를 변경하지 못했어요." : "안내문을 변경하지 못했어요.");
    } finally {
      if (!signal.aborted) {
        pending.current = false;
        setBusy(false);
      }
    }
  }

  return <section aria-label="MCP 서버 관리" className="wm-settings @container grid min-w-0 gap-4">
    {dialog}
    <header className="grid min-w-0 items-center gap-3 rounded-xl bg-muted/70 p-4 @2xl:grid-cols-[minmax(0,1fr)_auto]">
      <div className="grid gap-1">
        <h2 className="text-t5 font-semibold">MCP 서버 관리</h2>
        <p className="break-keep text-t7 text-body">사용을 중지하면 MCP 도구로 연결할 수 없어요. 관리 화면에서 다시 시작할 수 있어요.</p>
      </div>
      {status && <div className="flex flex-wrap items-center gap-2 @2xl:justify-end">
        <Badge variant={status.enabled ? "secondary" : "outline"}>
          {status.enabled ? "활성 (기록 허용)" : "일시 중지 (기록 차단)"}
        </Badge>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void change({ kind: "toggle" })}>
          {status.enabled ? "사용 중지" : "재개"}
        </Button>
      </div>}
    </header>
    {!editing && message && <SuccessNotice>{message}</SuccessNotice>}
    {!editing && error && <Alert variant="destructive" className="grid gap-2">
      <p>{error}</p>
      {!status && <Button type="button" variant="outline" className="justify-self-start"
        onClick={() => { setError(""); setRevision(previous => previous + 1); }}>다시 시도</Button>}
    </Alert>}
    {!status && !error && <ListLoading>MCP 상태를 불러오고 있어요.</ListLoading>}
    {status && guideEditors.map(({ guide, title, hint }) => {
      if (guide === "git" && !gitAvailable) return null;
      const fieldId = id + "-" + guide;
      const value = drafts[guide] ?? status[`${guide}_guide`];
      const dirty = value !== status[`${guide}_guide`];
      return <section key={guide} aria-label={title} className="grid min-w-0 gap-3 border-t py-4 @lg:grid-cols-[minmax(0,1fr)_auto] @lg:items-center">
        <div className="grid min-w-0 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-t5 font-semibold">{title}</h3>
            <Badge variant={dirty ? "secondary" : "outline"}>
              {dirty ? "저장하지 않은 변경" : status[`${guide}_is_default`] ? "기본값 사용 중" : "사용자 지정"}
            </Badge>
          </div>
          <p className="break-keep text-t7 text-body">{hint}</p>
        </div>
        <Button type="button" variant="outline" className="justify-self-start" aria-label={title + " 편집"}
          aria-haspopup="dialog" disabled={busy} onClick={() => { setError(""); setMessage(""); setEditing(guide); }}>편집</Button>
        {editing === guide && <WorkspaceDialog title={title + " 편집"} close={() => setEditing(null)} busy={busy}>
          <form className="grid min-w-0 gap-3" onSubmit={event => {
            event.preventDefault();
            if (dirty) void change({ kind: "save", guide });
          }}>
            <Label htmlFor={fieldId}>안내문</Label>
            <Textarea id={fieldId} data-initial-focus aria-describedby={fieldId + "-hint"}
              value={value} onChange={event => { setMessage(""); setDrafts(previous => ({ ...previous, [guide]: event.target.value })); }}
              rows={8} disabled={busy} className="min-h-44 w-full min-w-0 resize-y" />
            <p id={fieldId + "-hint"} className="text-t7 text-body">{hint}</p>
            {error && <Alert variant="destructive">{error}</Alert>}
            {message && <SuccessNotice>{message}</SuccessNotice>}
            <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
              <Button type="button" variant="ghost" className="mr-auto" disabled={busy || (!dirty && status[`${guide}_is_default`])}
                onClick={() => void change({ kind: "reset", guide })}>기본값 복원</Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(null)}>닫기</Button>
              <Button type="submit" disabled={busy || !dirty} aria-busy={busy}>저장(적용)</Button>
            </div>
          </form>
        </WorkspaceDialog>}
      </section>;
    })}
  </section>;
}
